import { ponder } from 'ponder:registry';
import { CommonEcosystem, EquityDelegation, EquityTrade, EquityTradeChart } from 'ponder:schema';
import { Address } from 'viem';
import { recordEquity } from './lib/EcosystemDaily';
import { touch } from './lib/SyncState';
import { normalizeAddress } from './utils/format';

/*
Events

Equity:Trade
Equity:Delegation
*/

ponder.on('Equity:Trade', async ({ event, context }) => {
	await touch(context, event, 'equity');

	const trader: Address = normalizeAddress(event.args.who);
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
		// cnt invested
		await context.db
			.insert(CommonEcosystem)
			.values({ chainId: context.chain.id, id: 'Equity:InvestedCounter', value: '', amount: 1n })
			.onConflictDoUpdate((current) => ({ amount: current.amount + 1n }));
		// accum.
		await context.db
			.insert(CommonEcosystem)
			.values({ chainId: context.chain.id, id: 'Equity:Invested', value: '', amount: amount })
			.onConflictDoUpdate((current) => ({ amount: current.amount + amount }));
		// calc fee PPM for raw data
		await context.db
			.insert(CommonEcosystem)
			.values({ chainId: context.chain.id, id: 'Equity:InvestedFeePaidPPM', value: '', amount: amount * 3000n })
			.onConflictDoUpdate((current) => ({ amount: current.amount + amount * 3000n }));
		// update trades, unique key
		await context.db.insert(EquityTrade).values({
			chainId: context.chain.id,
			kind: 'Invested',
			count: counter.amount,
			trader,
			amount,
			shares,
			price,
			created: time,
			txHash: event.transaction.hash,
		});
	} else {
		// cnt redeemed
		await context.db
			.insert(CommonEcosystem)
			.values({ chainId: context.chain.id, id: 'Equity:RedeemedCounter', value: '', amount: 1n })
			.onConflictDoUpdate((current) => ({ amount: current.amount + 1n }));
		// accum.
		await context.db
			.insert(CommonEcosystem)
			.values({ chainId: context.chain.id, id: 'Equity:Redeemed', value: '', amount: amount })
			.onConflictDoUpdate((current) => ({ amount: current.amount + amount }));
		// calc fee PPM for raw data
		await context.db
			.insert(CommonEcosystem)
			.values({ chainId: context.chain.id, id: 'Equity:RedeemedFeePaidPPM', value: '', amount: amount * 3000n })
			.onConflictDoUpdate((current) => ({ amount: current.amount + amount * 3000n }));
		// update trades, unique key
		await context.db.insert(EquityTrade).values({
			chainId: context.chain.id,
			kind: 'Redeemed',
			count: counter.amount,
			trader,
			amount,
			shares,
			price,
			created: time,
			txHash: event.transaction.hash,
		});
	}

	await recordEquity(context, event);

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
			owner: normalizeAddress(event.args.from),
			delegatedTo: normalizeAddress(event.args.to),
		})
		.onConflictDoUpdate(() => ({
			delegatedTo: normalizeAddress(event.args.to),
		}));
});
