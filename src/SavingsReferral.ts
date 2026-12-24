import { SavingsABI } from '@frankencoin/zchf';
import { ponder, type Context } from 'ponder:registry';
import {
	CommonEcosystem,
	SavingsActivity,
	SavingsMapping,
	SavingsReferrerEarnings,
	SavingsReferrerMapping,
	SavingsStatus,
} from 'ponder:schema';
import { Address, decodeEventLog, erc20Abi, Hash, zeroAddress } from 'viem';
import { recordSavings } from './lib/EcosystemDaily';
import { getSavingsRate } from './lib/SavingsRate';
import { normalizeAddress } from './utils/format';
import { zchfAddress } from './lib/Chain';
import { touch } from './lib/SyncState';

/*
Events

SavingsReferral:Saved
SavingsReferral:InterestCollected
SavingsReferral:Withdrawn
*/

ponder.on('SavingsReferral:Saved', async ({ event, context }) => {
	await touch(context, event, 'savings');

	const { client } = context;
	const { amount } = event.args;

	const updated = event.block.timestamp;
	const chainId = context.chain.id;
	const module = normalizeAddress(event.log.address);
	const account: Address = normalizeAddress(event.args.account);

	const [ratePPM, [, , referrer, referrerFee]] = await Promise.all([
		getSavingsRate(context, module),
		client.readContract({ abi: SavingsABI, address: module, functionName: 'savings', args: [account] }),
	]);

	// update total saved
	await context.db
		.insert(CommonEcosystem)
		.values({
			chainId: context.chain.id,
			id: 'Savings:TotalSaved',
			value: '',
			amount: amount,
		})
		.onConflictDoUpdate((current) => ({
			amount: current.amount + amount,
		}));

	await recordSavings(context, event, amount);

	// update global status
	const status = await context.db
		.insert(SavingsStatus)
		.values({
			chainId,
			module,
			updated,
			save: amount,
			withdraw: 0n,
			interest: 0n,
			balance: amount,
			rate: ratePPM,
			counterSave: 1n,
			counterWithdraw: 0n,
			counterInterest: 0n,
			counterRateProposed: 0n,
			counterRateChanged: 0n,
		})
		.onConflictDoUpdate((current) => ({
			updated,
			rate: ratePPM,
			save: current.save + amount,
			balance: current.balance + amount,
			counterSave: current.counterSave + 1n,
		}));

	// update mapping
	const mapping = await context.db
		.insert(SavingsMapping)
		.values({
			chainId,
			module,
			account,
			created: updated,
			updated,
			save: amount,
			withdraw: 0n,
			interest: 0n,
			balance: amount,
			counterSave: 1n,
			counterWithdraw: 0n,
			counterInterest: 0n,
		})
		.onConflictDoUpdate((current) => ({
			updated,
			save: current.save + amount,
			balance: current.balance + amount,
			counterSave: current.counterSave + 1n, // count
		}));

	const counter = mapping.counterSave + mapping.counterInterest + mapping.counterWithdraw;

	// flat indexing
	await context.db.insert(SavingsActivity).values({
		chainId,
		module,
		account,
		created: updated,
		blockheight: event.block.number,
		count: counter,
		txHash: event.transaction.hash,
		kind: 'Saved',
		amount,
		rate: ratePPM,
		save: mapping.save,
		withdraw: mapping.withdraw,
		interest: mapping.interest,
		balance: mapping.balance,
	});

	// referrer mapping indexing
	await context.db
		.insert(SavingsReferrerMapping)
		.values({
			chainId,
			module,
			account,
			created: updated,
			updated,
			balance: mapping.balance,
			referrer: normalizeAddress(referrer),
			referrerFee,
		})
		.onConflictDoUpdate((current) => ({
			updated,
			referrer: normalizeAddress(referrer),
			referrerFee,
		}));
});

ponder.on('SavingsReferral:InterestCollected', async ({ event, context }) => {
	await touch(context, event, 'savings');

	const { client } = context;
	const { interest, referrerFee: earnings } = event.args;

	const updated = event.block.timestamp;
	const chainId = context.chain.id;
	const module = normalizeAddress(event.log.address);
	const account: Address = normalizeAddress(event.args.account);
	// the referrer fee is part of the interest paid, but is not credited to the saver
	const credited = interest - earnings;

	const [ratePPM, [, , referrer, referrerFee]] = await Promise.all([
		getSavingsRate(context, module),
		client.readContract({ abi: SavingsABI, address: module, functionName: 'savings', args: [account] }),
	]);

	// update total interest collected
	await context.db
		.insert(CommonEcosystem)
		.values({
			chainId: context.chain.id,
			id: 'Savings:TotalInterestCollected',
			value: '',
			amount: interest,
		})
		.onConflictDoUpdate((current) => ({
			amount: current.amount + interest,
		}));

	await recordSavings(context, event, credited);

	// update global status
	const status = await context.db
		.insert(SavingsStatus)
		.values({
			chainId,
			module,
			updated,
			save: 0n,
			withdraw: 0n,
			interest: interest,
			balance: credited,
			rate: ratePPM,
			counterSave: 0n,
			counterWithdraw: 0n,
			counterInterest: 1n,
			counterRateProposed: 0n,
			counterRateChanged: 0n,
		})
		.onConflictDoUpdate((current) => ({
			updated,
			rate: ratePPM,
			interest: current.interest + interest,
			balance: current.balance + credited,
			counterInterest: current.counterInterest + 1n,
		}));

	// update mapping
	const mapping = await context.db
		.insert(SavingsMapping)
		.values({
			chainId,
			module,
			account,
			created: updated,
			updated,
			save: 0n,
			withdraw: 0n,
			interest: interest,
			balance: credited,
			counterSave: 0n,
			counterWithdraw: 0n,
			counterInterest: 1n,
		})
		.onConflictDoUpdate((current) => ({
			updated,
			interest: current.interest + interest,
			balance: current.balance + credited,
			counterInterest: current.counterInterest + 1n, // count
		}));

	const counter = mapping.counterSave + mapping.counterInterest + mapping.counterWithdraw;

	// flat indexing
	await context.db.insert(SavingsActivity).values({
		chainId,
		module,
		account,
		created: updated,
		blockheight: event.block.number,
		count: counter,
		txHash: event.transaction.hash,
		kind: 'InterestCollected',
		amount: interest,
		rate: ratePPM,
		save: mapping.save,
		withdraw: mapping.withdraw,
		interest: mapping.interest,
		balance: mapping.balance,
	});

	// `referrer` is read at the end of the block, after a possible change of referrer in the same call or block.
	// The fee went to the referrer before that change, so take it from the fee transfer.
	const paidReferrer = earnings > 0n ? await feeRecipient(context, event.transaction.hash, event.log.logIndex, module, earnings) : zeroAddress;

	// referrer mapping indexing
	await context.db
		.insert(SavingsReferrerMapping)
		.values({
			chainId,
			module,
			account,
			created: updated,
			updated,
			balance: mapping.balance,
			referrer: normalizeAddress(referrer),
			referrerFee,
		})
		.onConflictDoUpdate((current) => ({
			updated,
			referrer: normalizeAddress(referrer),
			referrerFee,
		}));

	// referrer earnings indexing
	if (paidReferrer !== zeroAddress && earnings > 0n) {
		await context.db
			.insert(SavingsReferrerEarnings)
			.values({
				chainId,
				module,
				account,
				created: updated,
				updated,
				referrer: paidReferrer,
				earnings: earnings,
			})
			.onConflictDoUpdate((current) => ({
				updated,
				earnings: current.earnings + earnings,
			}));
	}
});

ponder.on('SavingsReferral:Withdrawn', async ({ event, context }) => {
	await touch(context, event, 'savings');

	const { client } = context;
	const { amount } = event.args;

	const updated = event.block.timestamp;
	const chainId = context.chain.id;
	const module = normalizeAddress(event.log.address);
	const account: Address = normalizeAddress(event.args.account);

	const [ratePPM, [, , referrer, referrerFee]] = await Promise.all([
		getSavingsRate(context, module),
		client.readContract({ abi: SavingsABI, address: module, functionName: 'savings', args: [account] }),
	]);

	// update total withdrawn
	await context.db
		.insert(CommonEcosystem)
		.values({
			chainId: context.chain.id,
			id: 'Savings:TotalWithdrawn',
			value: '',
			amount: amount,
		})
		.onConflictDoUpdate((current) => ({
			amount: current.amount + amount,
		}));

	await recordSavings(context, event, -amount);

	// update global status
	const status = await context.db
		.insert(SavingsStatus)
		.values({
			chainId,
			module,
			updated,
			save: 0n,
			withdraw: amount,
			interest: 0n,
			balance: -amount,
			rate: ratePPM,
			counterSave: 0n,
			counterWithdraw: 1n,
			counterInterest: 0n,
			counterRateProposed: 0n,
			counterRateChanged: 0n,
		})
		.onConflictDoUpdate((current) => ({
			updated,
			rate: ratePPM,
			withdraw: current.withdraw + amount, // double entry
			balance: current.balance - amount, // deduct from balance
			counterWithdraw: current.counterWithdraw + 1n,
		}));

	// update mapping
	// insert-or-update: the contract emits Withdrawn (amount 0) even for accounts that never saved
	const mapping = await context.db
		.insert(SavingsMapping)
		.values({
			chainId,
			module,
			account,
			created: updated,
			updated,
			save: 0n,
			withdraw: amount,
			interest: 0n,
			balance: -amount,
			counterSave: 0n,
			counterWithdraw: 1n,
			counterInterest: 0n,
		})
		.onConflictDoUpdate((current) => ({
			updated,
			withdraw: current.withdraw + amount,
			balance: current.balance - amount,
			counterWithdraw: current.counterWithdraw + 1n, // count
		}));

	const counter = mapping.counterSave + mapping.counterInterest + mapping.counterWithdraw;

	// flat indexing
	await context.db.insert(SavingsActivity).values({
		chainId,
		module,
		account,
		created: updated,
		blockheight: event.block.number,
		count: counter,
		txHash: event.transaction.hash,
		kind: 'Withdrawn',
		amount: amount,
		rate: ratePPM,
		save: mapping.save,
		withdraw: mapping.withdraw,
		interest: mapping.interest,
		balance: mapping.balance,
	});

	// referrer mapping indexing
	await context.db
		.insert(SavingsReferrerMapping)
		.values({
			chainId,
			module,
			account,
			created: updated,
			updated,
			balance: mapping.balance,
			referrer: normalizeAddress(referrer),
			referrerFee,
		})
		.onConflictDoUpdate((current) => ({
			updated,
			referrer: normalizeAddress(referrer),
			referrerFee,
		}));
});

/**
 * Receiver of the referral fee. `refresh()` transfers the fee (ZCHF `Transfer` from the module) right before it emits
 * `InterestCollected`, and only afterwards does `setReferrer()` install a new referrer.
 */
async function feeRecipient(context: Pick<Context, 'client' | 'chain'>, hash: Hash, logIndex: number, module: Address, fee: bigint): Promise<Address> {
	const receipt = await context.client.getTransactionReceipt({ hash });
	const log = receipt.logs.find((l) => l.logIndex === logIndex - 1);
	if (log && normalizeAddress(log.address) === normalizeAddress(zchfAddress(context.chain.id))) {
		try {
			const transfer = decodeEventLog({ abi: erc20Abi, data: log.data, topics: log.topics, eventName: 'Transfer' });
			if (normalizeAddress(transfer.args.from) === module && transfer.args.value === fee) return normalizeAddress(transfer.args.to);
		} catch {
			// not a Transfer, handled below
		}
	}
	throw new Error(`No referral fee transfer before InterestCollected (tx ${hash}, log ${logIndex})`);
}
