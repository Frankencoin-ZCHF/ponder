import { ponder, type Context } from 'ponder:registry';
import { CommonEcosystem, EarningsIndex, ERC20Status, FrankencoinMinter, FrankencoinProfitLoss } from 'ponder:schema';
import { parseEther } from 'viem';
import { EquityABI } from '@frankencoin/zchf';
import { recordEquity } from './lib/EcosystemDaily';
import { normalizeAddress } from './utils/format';
import { hasEquity, requireAddress } from './lib/Chain';
import { touch } from './lib/SyncState';

/*
Events

Frankencoin:Profit
Frankencoin:Loss
Frankencoin:MinterApplied
Frankencoin:MinterDenied
*/

/*
@dev
Ponder doesn’t allow context.client.readContract to switch chains dynamically, because context.client is tied to the chain of the event source.
To perform a contract read on a different chain, you need to create a separate public client in your event handler or in a utility file using viem's createPublicClient.
*/

async function fpsSupply(context: Context<'Frankencoin:Profit' | 'Frankencoin:Loss'>): Promise<bigint> {
	const token = normalizeAddress(requireAddress(context.chain.id, 'equity'));
	const status = await context.db.find(ERC20Status, { chainId: context.chain.id, token });
	return status?.supply ?? 0n;
}

/** Running total of the home chain's own events. Unlike `Equity:Profits` and `Losses`, settlements are not deducted. */
async function addBooked(context: Context<'Frankencoin:Profit' | 'Frankencoin:Loss'>, id: string, amount: bigint) {
	await context.db
		.insert(CommonEcosystem)
		.values({ chainId: context.chain.id, id, value: '', amount })
		.onConflictDoUpdate((current) => ({ amount: current.amount + amount }));
}

/** Advances the earnings index and records it, together with the price, for reports. */
async function addEarningsPerFPS(
	context: Context<'Frankencoin:Profit' | 'Frankencoin:Loss'>,
	event: { block: { number: bigint; timestamp: bigint }; log: { logIndex: number } },
	perToken: bigint
) {
	const chainId = context.chain.id;

	const running = await context.db
		.insert(CommonEcosystem)
		.values({ chainId, id: 'Equity:EarningsPerFPS', value: '', amount: perToken })
		.onConflictDoUpdate((current) => ({ amount: current.amount + perToken }));
	const price = await context.client.readContract({ abi: EquityABI, address: requireAddress(chainId, 'equity'), functionName: 'price' });

	await context.db.insert(EarningsIndex).values({
		chainId,
		blockNumber: event.block.number,
		logIndex: event.log.logIndex,
		created: event.block.timestamp,
		index: running.amount,
		price,
	});
}

ponder.on('Frankencoin:Profit', async ({ event, context }) => {
	await touch(context, event, 'minters');
	await touch(context, event, 'equity');

	const minter = normalizeAddress(event.args.reportingMinter);
	const isHomeChain = hasEquity(context.chain.id);

	// one query at a time: handlers share a single database connection
	// upsert ProfitLossCounter
	const counter = await context.db
		.insert(CommonEcosystem)
		.values({ chainId: context.chain.id, id: 'Equity:ProfitLossCounter', value: '', amount: 1n })
		.onConflictDoUpdate((current) => ({ amount: current.amount + 1n }));
	// upsert ProfitCounter
	await context.db
		.insert(CommonEcosystem)
		.values({ chainId: context.chain.id, id: 'Equity:ProfitCounter', value: '', amount: 1n })
		.onConflictDoUpdate((current) => ({ amount: current.amount + 1n }));
	// upsert Profits
	const profits = await context.db
		.insert(CommonEcosystem)
		.values({ chainId: context.chain.id, id: 'Equity:Profits', value: '', amount: event.args.amount })
		.onConflictDoUpdate((current) => ({ amount: current.amount + event.args.amount }));
	// upsert Losses
	const losses = await context.db
		.insert(CommonEcosystem)
		.values({ chainId: context.chain.id, id: 'Equity:Losses', value: '', amount: 0n })
		.onConflictDoUpdate((current) => ({ amount: current.amount + 0n }));
	// FPS supply at exactly this log. An eth_call would return the supply at the end of the block,
	// which is wrong when FPS is minted or burned later in the same block.
	const fpsTotalSupply = isHomeChain ? await fpsSupply(context) : 0n;

	let earningsPerFPS = { amount: 0n };
	if (isHomeChain) {
		const perToken = fpsTotalSupply > 0n ? (event.args.amount * parseEther('1')) / fpsTotalSupply : 0n;
		earningsPerFPS.amount = perToken;

		await addBooked(context, 'Equity:BookedProfits', event.args.amount);
		await addEarningsPerFPS(context, event, perToken);
	}

	// flat indexing earnings
	await context.db.insert(FrankencoinProfitLoss).values({
		chainId: context.chain.id,
		count: counter.amount,
		created: event.block.timestamp,
		kind: 'Profit',
		amount: event.args.amount,
		minter: minter,
		profits: profits.amount,
		losses: losses.amount,
		perFPS: earningsPerFPS.amount,
	});

	if (isHomeChain) await recordEquity(context, event);
});

ponder.on('Frankencoin:Loss', async ({ event, context }) => {
	await touch(context, event, 'minters');
	await touch(context, event, 'equity');

	const minter = normalizeAddress(event.args.reportingMinter);
	const isHomeChain = hasEquity(context.chain.id);

	// one query at a time: handlers share a single database connection
	// upsert ProfitLossCounter
	const counter = await context.db
		.insert(CommonEcosystem)
		.values({ chainId: context.chain.id, id: 'Equity:ProfitLossCounter', value: '', amount: 1n })
		.onConflictDoUpdate((current) => ({ amount: current.amount + 1n }));
	// upsert LossCounter
	await context.db
		.insert(CommonEcosystem)
		.values({ chainId: context.chain.id, id: 'Equity:LossCounter', value: '', amount: 1n })
		.onConflictDoUpdate((current) => ({ amount: current.amount + 1n }));
	// upsert Profits
	const profits = await context.db
		.insert(CommonEcosystem)
		.values({ chainId: context.chain.id, id: 'Equity:Profits', value: '', amount: 0n })
		.onConflictDoUpdate((current) => ({ amount: current.amount + 0n }));
	// upsert Losses
	const losses = await context.db
		.insert(CommonEcosystem)
		.values({ chainId: context.chain.id, id: 'Equity:Losses', value: '', amount: event.args.amount })
		.onConflictDoUpdate((current) => ({ amount: current.amount + event.args.amount }));
	// FPS supply at exactly this log. An eth_call would return the supply at the end of the block,
	// which is wrong when FPS is minted or burned later in the same block.
	const fpsTotalSupply = isHomeChain ? await fpsSupply(context) : 0n;

	let earningsPerFPS = { amount: 0n };
	if (isHomeChain) {
		const perToken = fpsTotalSupply > 0n ? -(event.args.amount * parseEther('1')) / fpsTotalSupply : 0n;
		earningsPerFPS.amount = perToken;

		await addBooked(context, 'Equity:BookedLosses', event.args.amount);
		await addEarningsPerFPS(context, event, perToken);
	}

	// flat indexing earnings
	await context.db.insert(FrankencoinProfitLoss).values({
		chainId: context.chain.id,
		count: counter.amount,
		created: event.block.timestamp,
		kind: 'Loss',
		amount: event.args.amount,
		minter: minter,
		profits: profits.amount,
		losses: losses.amount,
		perFPS: earningsPerFPS.amount,
	});

	if (isHomeChain) await recordEquity(context, event);
});

ponder.on('Frankencoin:MinterApplied', async ({ event, context }) => {
	await touch(context, event, 'minters');

	const minter = normalizeAddress(event.args.minter);

	// upsert status
	await context.db
		.insert(CommonEcosystem)
		.values({
			chainId: context.chain.id,
			id: 'Frankencoin:MinterAppliedCounter',
			value: '',
			amount: 1n,
		})
		.onConflictDoUpdate((current) => ({
			amount: current.amount + 1n,
		}));

	// upsert minter mapping
	// @dev: a vetoed minter can be proposed again. Ponder skips `undefined` in updates, only `null` clears the veto.
	await context.db
		.insert(FrankencoinMinter)
		.values({
			chainId: context.chain.id,
			txHash: event.transaction.hash,
			minter: minter,
			applicationPeriod: event.args.applicationPeriod,
			applicationFee: event.args.applicationFee,
			applyMessage: event.args.message,
			applyDate: event.block.timestamp,
			suggestor: event.transaction.from,
		})
		.onConflictDoUpdate((current) => ({
			txHash: event.transaction.hash,
			applicationPeriod: event.args.applicationPeriod,
			applicationFee: event.args.applicationFee,
			applyMessage: event.args.message,
			applyDate: event.block.timestamp,
			suggestor: event.transaction.from,
			denyDate: null,
			denyMessage: null,
			denyTxHash: null,
			vetor: null,
		}));
});

ponder.on('Frankencoin:MinterDenied', async ({ event, context }) => {
	await touch(context, event, 'minters');

	const minter = normalizeAddress(event.args.minter);

	// upsert status
	await context.db
		.insert(CommonEcosystem)
		.values({
			chainId: context.chain.id,
			id: 'Frankencoin:MinterDeniedCounter',
			value: '',
			amount: 1n,
		})
		.onConflictDoUpdate((current) => ({
			amount: current.amount + 1n,
		}));

	// upsert minter mapping
	await context.db.update(FrankencoinMinter, { chainId: context.chain.id, minter }).set((current) => ({
		denyMessage: event.args.message,
		denyDate: event.block.timestamp,
		denyTxHash: event.transaction.hash,
		vetor: event.transaction.from,
	}));
});
