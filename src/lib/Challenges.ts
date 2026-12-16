import { type Context } from 'ponder:registry';
import { Challenge, ChallengeBid, CommonEcosystem } from 'ponder:schema';
import { Address } from 'viem';
import { normalizeAddress } from '../utils/format';
import { countPosition } from './Positions';
import { touch } from './SyncState';

// Challenge bookkeeping shared by both hub versions.

type Ctx = Pick<Context, 'db' | 'chain' | 'client'>;
type Ev = {
	block: { number: bigint; hash: `0x${string}`; timestamp: bigint };
	transaction: { hash: `0x${string}`; from: Address };
};

async function countEcosystem(context: Ctx, id: string) {
	await context.db
		.insert(CommonEcosystem)
		.values({ chainId: context.chain.id, id, value: '', amount: 1n })
		.onConflictDoUpdate((current) => ({ amount: current.amount + 1n }));
}

export async function startChallenge(
	context: Ctx,
	event: Ev,
	values: {
		version: 1 | 2;
		position: Address;
		number: bigint;
		challenger: Address;
		start: bigint;
		duration: bigint;
		size: bigint;
		liqPrice: bigint;
	}
) {
	const position = normalizeAddress(values.position);

	await context.db.insert(Challenge).values({
		...values,
		position,
		chainId: context.chain.id,
		txHash: event.transaction.hash,
		created: event.block.timestamp,
		bids: 0n,
		filledSize: 0n,
		acquiredCollateral: 0n,
		status: 'Active',
	});

	await countEcosystem(context, `MintingHubV${values.version}:TotalChallenges`);
	await countPosition(context, position, 'challengesStarted');
	await touch(context, event, 'challenges');
}

export async function findChallenge(context: Ctx, position: Address, number: bigint) {
	const challenge = await context.db.find(Challenge, { chainId: context.chain.id, position: normalizeAddress(position), number });
	if (!challenge) throw new Error(`Challenge ${number} of position ${position} not found`);
	return challenge;
}

export async function recordBid(
	context: Ctx,
	event: Ev,
	challenge: typeof Challenge.$inferSelect,
	values: {
		bidType: 'Averted' | 'Succeeded';
		bid: bigint;
		price: bigint;
		filledSize: bigint;
		acquiredCollateral: bigint;
		/** remaining size on chain is zero */
		isFinished: boolean;
	}
) {
	const { isFinished, ...bid } = values;
	const { chainId, position, number, version } = challenge;

	await context.db.insert(ChallengeBid).values({
		...bid,
		chainId,
		position,
		number,
		version,
		numberBid: challenge.bids,
		txHash: event.transaction.hash,
		bidder: event.transaction.from,
		created: event.block.timestamp,
		challengeSize: challenge.size,
	});

	await context.db.update(Challenge, { chainId, position, number }).set((current) => ({
		bids: current.bids + 1n,
		filledSize: current.filledSize + values.filledSize,
		acquiredCollateral: current.acquiredCollateral + values.acquiredCollateral,
		status: isFinished ? 'Success' : current.status,
	}));

	const averted = values.bidType === 'Averted';
	await countEcosystem(context, `MintingHubV${version}:Total${values.bidType}Bids`);
	await countPosition(context, position, averted ? 'bidsAverted' : 'bidsSucceeded');
	await touch(context, event, 'challenges');
}
