import { type Context } from 'ponder:registry';
import { Position, PositionAggregate, PositionAggregateHistory, PositionCounter } from 'ponder:schema';
import { Address } from 'viem';
import { normalizeAddress } from '../utils/format';
import { requireAddress } from './Chain';
import { getSavingsRate } from './SavingsRate';
import { touch } from './SyncState';

// All writes to `Position` go through this file, so aggregates and sync state cannot drift.

type Ctx = Pick<Context, 'db' | 'chain' | 'client'>;
type Ev = { block: { number: bigint; hash: `0x${string}`; timestamp: bigint } };
type PositionRow = typeof Position.$inferSelect;
type Counter = 'ownerTransfers' | 'mintingUpdates' | 'challengesStarted' | 'bidsAverted' | 'bidsSucceeded';

/** A closed or denied position can mint and clone nothing: its availability is stored as 0 and no longer refreshed. */
export function isInactive(position: { closed: boolean; denied: boolean }) {
	return position.closed || position.denied;
}

export function findPosition(context: Ctx, position: Address) {
	return context.db.find(Position, { chainId: context.chain.id, position: normalizeAddress(position) });
}

export async function insertPosition(context: Ctx, event: Ev, values: typeof Position.$inferInsert) {
	const row = await context.db.insert(Position).values(values);
	await applyToAggregate(context, event, null, row);
	await touch(context, event, 'positions');
}

/** Returns null if the position is not (yet) known. */
export async function updatePosition(
	context: Ctx,
	event: Ev,
	position: Address,
	patch: Partial<Omit<PositionRow, 'chainId' | 'position' | 'version' | 'updated'>>
) {
	const before = await findPosition(context, position);
	if (!before) return null;

	const after = await context.db
		.update(Position, { chainId: context.chain.id, position: normalizeAddress(position) })
		.set({ ...patch, updated: event.block.timestamp });

	await applyToAggregate(context, event, before, after);
	await touch(context, event, 'positions');
	return after;
}

/** Increments one counter and returns its new value. */
export async function countPosition(context: Ctx, position: Address, counter: Counter): Promise<bigint> {
	const row = await context.db
		.insert(PositionCounter)
		.values({
			chainId: context.chain.id,
			position: normalizeAddress(position),
			ownerTransfers: 0n,
			mintingUpdates: 0n,
			challengesStarted: 0n,
			bidsAverted: 0n,
			bidsSucceeded: 0n,
			[counter]: 1n,
		})
		.onConflictDoUpdate((current) => ({ [counter]: current[counter] + 1n }));

	return row[counter];
}

function contribution(p: PositionRow | null) {
	if (!p || p.closed || p.denied || p.minted <= 0n) return { minted: 0n, weighted: 0n };
	const ppm = BigInt((p.version === 1 ? p.annualInterestPPM : p.riskPremiumPPM) ?? 0);
	return { minted: p.minted, weighted: p.minted * ppm };
}

async function applyToAggregate(context: Ctx, event: Ev, before: PositionRow | null, after: PositionRow) {
	const a = contribution(before);
	const b = contribution(after);
	if (a.minted === b.minted && a.weighted === b.weighted) return;

	const baseRatePPM = after.version === 2 ? await getSavingsRate(context, requireAddress(context.chain.id, 'savingsV2')) : 0;

	await writeAggregate(context, event, after.version, b.minted - a.minted, b.weighted - a.weighted, baseRatePPM);
}

/** Recomputes the V2 interest forecast (`annualInterests`) after the lead rate changed. */
export async function applyBaseRate(context: Ctx, event: Ev, baseRatePPM: number) {
	const current = await context.db.find(PositionAggregate, { chainId: context.chain.id, version: 2 });
	if (!current) return;

	await touch(context, event, 'positions');
	await writeAggregate(context, event, 2, 0n, 0n, baseRatePPM);
}

async function writeAggregate(context: Ctx, event: Ev, version: number, minted: bigint, weighted: bigint, baseRatePPM: number) {
	const key = { chainId: context.chain.id, version };
	const current = await context.db.find(PositionAggregate, key);

	const totalMinted = (current?.totalMinted ?? 0n) + minted;
	const weightedPPM = (current?.weightedPPM ?? 0n) + weighted;
	const values = {
		updated: event.block.timestamp,
		totalMinted,
		weightedPPM,
		baseRatePPM,
		annualInterests: (weightedPPM + BigInt(baseRatePPM) * totalMinted) / 1_000_000n,
	};

	await context.db
		.insert(PositionAggregate)
		.values({ ...key, ...values })
		.onConflictDoUpdate(() => values);

	await context.db
		.insert(PositionAggregateHistory)
		.values({ ...key, ...values })
		.onConflictDoUpdate(() => values);
}
