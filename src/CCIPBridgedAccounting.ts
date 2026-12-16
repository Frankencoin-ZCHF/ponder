import { ponder } from 'ponder:registry';
import { CommonEcosystem, FrankencoinProfitLoss, BridgedAccountingReceivedSettlement } from 'ponder:schema';
import { updateTransactionLog } from './lib/TransactionLog';
import { normalizeAddress } from './utils/format';
import { touch } from './lib/SyncState';

/*
Events to correct accounting. P/L events emitted on sidechain and on sync, needs to be deducted once

CCIPBridgedAccounting:ReceivedProfits
CCIPBridgedAccounting:ReceivedLosses
CCIPBridgedAccounting:ReceivedSettlement

Note on EarningsPerFPS: the sidechain Profit/Loss event does not touch EarningsPerFPS (only mainnet
events do), while the mainnet re-emission on sync already added the per-token delta. So only the
Profits/Losses totals need to be deducted here; EarningsPerFPS must stay untouched and the flat
FrankencoinProfitLoss row records a per-event delta of 0 (perFPS is a delta on every row).
*/

ponder.on('CCIPBridgedAccounting:ReceivedProfits', async ({ event, context }) => {
	await touch(context, event, 'ccip');

	const minter = normalizeAddress(event.log.address); // CCIPBridgedAccounting

	// upsert ProfitLossCounter
	const counter = await context.db
		.insert(CommonEcosystem)
		.values({
			chainId: context.chain.id,
			id: 'Equity:ProfitLossCounter',
			value: '',
			amount: 1n,
		})
		.onConflictDoUpdate((current) => ({
			amount: current.amount + 1n,
		}));

	// upsert ReceivedProfitsCounter
	await context.db
		.insert(CommonEcosystem)
		.values({
			chainId: context.chain.id,
			id: 'Equity:ReceivedProfitsCounter',
			value: '',
			amount: 1n,
		})
		.onConflictDoUpdate((current) => ({
			amount: current.amount + 1n,
		}));

	// upsert Profits
	const profits = await context.db
		.insert(CommonEcosystem)
		.values({ chainId: context.chain.id, id: 'Equity:Profits', value: '', amount: -event.args.amount })
		.onConflictDoUpdate((current) => ({ amount: current.amount - event.args.amount }));

	// upsert Losses
	const losses = await context.db
		.insert(CommonEcosystem)
		.values({ chainId: context.chain.id, id: 'Equity:Losses', value: '', amount: 0n })
		.onConflictDoUpdate((current) => ({ amount: current.amount + 0n }));

	// EarningsPerFPS: neutral, already accounted for by the mainnet Profit event (see note above)

	// flat indexing earnings
	await context.db.insert(FrankencoinProfitLoss).values({
		chainId: context.chain.id,
		count: counter.amount,
		created: event.block.timestamp,
		kind: 'ReceivedProfits',
		amount: event.args.amount,
		minter: minter,
		profits: profits.amount,
		losses: losses.amount,
		perFPS: 0n,
	});

	// update analytics
	await updateTransactionLog({
		client: context.client,
		db: context.db,
		chainId: context.chain.id,
		blockNumber: event.block.number,
		timestamp: event.block.timestamp,
		kind: 'BridgedAccounting:ReceivedProfits',
		amount: event.args.amount,
		txHash: event.transaction.hash,
	});
});

ponder.on('CCIPBridgedAccounting:ReceivedLosses', async ({ event, context }) => {
	await touch(context, event, 'ccip');

	const amount = event.args.losses;
	const minter = normalizeAddress(event.log.address); // CCIPBridgedAccounting

	// upsert ProfitLossCounter
	const counter = await context.db
		.insert(CommonEcosystem)
		.values({
			chainId: context.chain.id,
			id: 'Equity:ProfitLossCounter',
			value: '',
			amount: 1n,
		})
		.onConflictDoUpdate((current) => ({
			amount: current.amount + 1n,
		}));

	// upsert ReceivedLossesCounter
	await context.db
		.insert(CommonEcosystem)
		.values({
			chainId: context.chain.id,
			id: 'Equity:ReceivedLossesCounter',
			value: '',
			amount: 1n,
		})
		.onConflictDoUpdate((current) => ({
			amount: current.amount + 1n,
		}));

	// upsert Profits
	const profits = await context.db
		.insert(CommonEcosystem)
		.values({ chainId: context.chain.id, id: 'Equity:Profits', value: '', amount: 0n })
		.onConflictDoUpdate((current) => ({ amount: current.amount + 0n }));

	// upsert Losses
	const losses = await context.db
		.insert(CommonEcosystem)
		.values({ chainId: context.chain.id, id: 'Equity:Losses', value: '', amount: -amount })
		.onConflictDoUpdate((current) => ({ amount: current.amount - amount }));

	// EarningsPerFPS: neutral, already accounted for by the mainnet Loss event (see note above)

	// flat indexing earnings
	await context.db.insert(FrankencoinProfitLoss).values({
		chainId: context.chain.id,
		count: counter.amount,
		created: event.block.timestamp,
		kind: 'ReceivedLosses',
		amount: amount,
		minter: minter,
		profits: profits.amount,
		losses: losses.amount,
		perFPS: 0n,
	});

	// update analytics
	await updateTransactionLog({
		client: context.client,
		db: context.db,
		chainId: context.chain.id,
		blockNumber: event.block.number,
		timestamp: event.block.timestamp,
		kind: 'BridgedAccounting:ReceivedLosses',
		amount: amount,
		txHash: event.transaction.hash,
	});
});

ponder.on('CCIPBridgedAccounting:ReceivedSettlement', async ({ event, context }) => {
	await touch(context, event, 'ccip');

	const { chain, sender, losses, profits } = event.args;
	const created = event.block.timestamp;

	// upsert ReceivedSettlementCounter
	const counter = await context.db
		.insert(CommonEcosystem)
		.values({
			chainId: context.chain.id,
			id: 'Equity:ReceivedSettlementCounter',
			value: '',
			amount: 1n,
		})
		.onConflictDoUpdate((current) => ({
			amount: current.amount + 1n,
		}));

	// upsert ReceivedProfits
	await context.db
		.insert(CommonEcosystem)
		.values({
			chainId: context.chain.id,
			id: 'Equity:ReceivedProfits',
			value: '',
			amount: profits,
		})
		.onConflictDoUpdate((current) => ({
			amount: current.amount + profits,
		}));

	// upsert ReceivedLosses
	await context.db
		.insert(CommonEcosystem)
		.values({
			chainId: context.chain.id,
			id: 'Equity:ReceivedLosses',
			value: '',
			amount: losses,
		})
		.onConflictDoUpdate((current) => ({
			amount: current.amount + losses,
		}));

	// flat indexing earnings
	await context.db.insert(BridgedAccountingReceivedSettlement).values({
		chainId: context.chain.id,
		chain,
		sender,
		created,
		count: counter.amount,
		kind: 'ReceivedSettlement',
		profits,
		losses,
	});
});
