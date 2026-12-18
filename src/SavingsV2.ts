import { ponder } from 'ponder:registry';
import { CommonEcosystem, SavingsActivity, SavingsMapping, SavingsStatus } from 'ponder:schema';
import { Address } from 'viem';
import { recordSavings } from './lib/EcosystemDaily';
import { getSavingsRate } from './lib/SavingsRate';
import { normalizeAddress } from './utils/format';
import { touch } from './lib/SyncState';

/*
Events

SavingsV2:Saved
SavingsV2:InterestCollected
SavingsV2:Withdrawn
*/

ponder.on('SavingsV2:Saved', async ({ event, context }) => {
	await touch(context, event, 'savings');

	const { amount } = event.args;

	const updated = event.block.timestamp;
	const chainId = context.chain.id;
	const module = normalizeAddress(event.log.address);
	const account: Address = normalizeAddress(event.args.account);

	const ratePPM = await getSavingsRate(context, module);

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
});

ponder.on('SavingsV2:InterestCollected', async ({ event, context }) => {
	await touch(context, event, 'savings');

	const { interest } = event.args;

	const updated = event.block.timestamp;
	const chainId = context.chain.id;
	const module = normalizeAddress(event.log.address);
	const account: Address = normalizeAddress(event.args.account);

	const ratePPM = await getSavingsRate(context, module);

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

	await recordSavings(context, event, interest);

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
			balance: interest,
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
			balance: current.balance + interest,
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
			balance: interest,
			counterSave: 0n,
			counterWithdraw: 0n,
			counterInterest: 1n,
		})
		.onConflictDoUpdate((current) => ({
			updated,
			interest: current.interest + interest,
			balance: current.balance + interest,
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
});

ponder.on('SavingsV2:Withdrawn', async ({ event, context }) => {
	await touch(context, event, 'savings');

	const { amount } = event.args;

	const updated = event.block.timestamp;
	const chainId = context.chain.id;
	const module = normalizeAddress(event.log.address);
	const account: Address = normalizeAddress(event.args.account);

	const ratePPM = await getSavingsRate(context, module);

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
});
