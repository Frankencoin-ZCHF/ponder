import { ponder } from 'ponder:registry';
import { CommonEcosystem, EquityDelegation, EquityTrade, EquityTradeChart } from 'ponder:schema';
import { Address } from 'viem';
import { updateTransactionLog } from './lib/TransactionLog';
import { touch } from './lib/SyncState';

/*
Events

Equity:Trade
Equity:Delegation
*/

ponder.on('Equity:Trade', async ({ event, context }) => {
	await touch(context, event, 'equity');

	const trader: Address = event.args.who;
	const amount: bigint = event.args.totPrice;
	const shares: bigint = event.args.amount;
	const price: bigint = event.args.newprice;
	const time: bigint = event.block.timestamp;

	const counter = await context.db
		.insert(CommonEcosystem)
		.values({
			chainId: context.chain.id,
			id: 'Equity:TradeCounter',
			value: '',
			amount: 1n,
		})
		.onConflictDoUpdate((current) => ({
			amount: current.amount + 1n,
		}));

	// invested or redeemed
	if (shares > 0n) {
		await Promise.all([
			// cnt invested
			context.db
				.insert(CommonEcosystem)
				.values({ chainId: context.chain.id, id: 'Equity:InvestedCounter', value: '', amount: 1n })
				.onConflictDoUpdate((current) => ({ amount: current.amount + 1n })),
			// accum.
			context.db
				.insert(CommonEcosystem)
				.values({ chainId: context.chain.id, id: 'Equity:Invested', value: '', amount: amount })
				.onConflictDoUpdate((current) => ({ amount: current.amount + amount })),
			// calc fee PPM for raw data
			context.db
				.insert(CommonEcosystem)
				.values({ chainId: context.chain.id, id: 'Equity:InvestedFeePaidPPM', value: '', amount: amount * 3000n })
				.onConflictDoUpdate((current) => ({ amount: current.amount + amount * 3000n })),
			// update trades, unique key
			context.db.insert(EquityTrade).values({
				chainId: context.chain.id,
				kind: 'Invested',
				count: counter.amount,
				trader,
				amount,
				shares,
				price,
				created: time,
				txHash: event.transaction.hash,
			}),
		]);

		await updateTransactionLog({
			client: context.client,
			db: context.db,
			chainId: context.chain.id,
			blockNumber: event.block.number,
			timestamp: event.block.timestamp,
			kind: 'Equity:Invested',
			amount,
			txHash: event.transaction.hash,
		});
	} else {
		await Promise.all([
			// cnt redeemed
			context.db
				.insert(CommonEcosystem)
				.values({ chainId: context.chain.id, id: 'Equity:RedeemedCounter', value: '', amount: 1n })
				.onConflictDoUpdate((current) => ({ amount: current.amount + 1n })),
			// accum.
			context.db
				.insert(CommonEcosystem)
				.values({ chainId: context.chain.id, id: 'Equity:Redeemed', value: '', amount: amount })
				.onConflictDoUpdate((current) => ({ amount: current.amount + amount })),
			// calc fee PPM for raw data
			context.db
				.insert(CommonEcosystem)
				.values({ chainId: context.chain.id, id: 'Equity:RedeemedFeePaidPPM', value: '', amount: amount * 3000n })
				.onConflictDoUpdate((current) => ({ amount: current.amount + amount * 3000n })),
			// update trades, unique key
			context.db.insert(EquityTrade).values({
				chainId: context.chain.id,
				kind: 'Redeemed',
				count: counter.amount,
				trader,
				amount,
				shares,
				price,
				created: time,
				txHash: event.transaction.hash,
			}),
		]);

		await updateTransactionLog({
			client: context.client,
			db: context.db,
			chainId: context.chain.id,
			blockNumber: event.block.number,
			timestamp: event.block.timestamp,
			kind: 'Equity:Redeemed',
			amount,
			txHash: event.transaction.hash,
		});
	}

	await context.db
		.insert(EquityTradeChart)
		.values({
			chainId: context.chain.id,
			timestamp: time,
			lastPrice: price,
		})
		.onConflictDoUpdate((current) => ({
			lastPrice: price,
		}));
});

ponder.on('Equity:Delegation', async ({ event, context }) => {
	await touch(context, event, 'equity');

	await context.db
		.insert(EquityDelegation)
		.values({
			chainId: context.chain.id,
			owner: event.args.from,
			delegatedTo: event.args.to,
		})
		.onConflictDoUpdate((current) => ({
			delegatedTo: event.args.to,
		}));
});
