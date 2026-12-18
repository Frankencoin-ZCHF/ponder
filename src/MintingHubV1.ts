import { ERC20ABI, MintingHubV1ABI, PositionV1ABI } from '@frankencoin/zchf';
import { ponder } from 'ponder:registry';
import { CommonEcosystem } from 'ponder:schema';
import { getAbiItem, maxUint256, toEventSelector } from 'viem';
import { findChallenge, recordBid, startChallenge } from './lib/Challenges';
import { indexMintingRevenue } from './lib/MintingRevenue';
import { findPosition, insertPosition, isInactive, updatePosition } from './lib/Positions';
import { ensureToken } from './lib/Token';
import { normalizeAddress } from './utils/format';
import { readWithFallback } from './utils/rpc';

const SUCCEEDED_TOPIC_V1 = toEventSelector(getAbiItem({ abi: MintingHubV1ABI, name: 'ChallengeSucceeded' }));

/*
Events

MintingHubV1:PositionOpened
MintingHubV1:ChallengeStarted
MintingHubV1:ChallengeAverted
MintingHubV1:ChallengeSucceeded
*/

ponder.on('MintingHubV1:PositionOpened', async ({ event, context }) => {
	const { client } = context;

	// ------------------------------------------------------------------
	// FROM EVENT & TRANSACTION
	const { position, owner, zchf, collateral, price } = event.args;

	const created: bigint = event.block.timestamp;

	// ------------------------------------------------------------------
	// CONST + ERC20 + CHANGEABLE (all independent, fetch in parallel)
	const [
		original,
		minimumCollateral,
		annualInterestPPM,
		reserveContribution,
		start,
		expiration,
		challengePeriod,
		collateralBalance,
		// @dev: Keep in mind for developer, "limitForClones" is "limit" from SC
		limitForClones,
		// @dev: Keep in mind for developer, "availableForClones" is "limitForClones" from SC
		availableForClones,
		minted,
		cooldown,
	] = await Promise.all([
		// not from the calldata: a clone of a clone belongs to the family's original
		client.readContract({ abi: PositionV1ABI, address: position, functionName: 'original' }),
		client.readContract({ abi: PositionV1ABI, address: position, functionName: 'minimumCollateral' }),
		client.readContract({ abi: PositionV1ABI, address: position, functionName: 'annualInterestPPM' }),
		client.readContract({ abi: PositionV1ABI, address: position, functionName: 'reserveContribution' }),
		client.readContract({ abi: PositionV1ABI, address: position, functionName: 'start' }),
		client.readContract({ abi: PositionV1ABI, address: position, functionName: 'expiration' }),
		client.readContract({ abi: PositionV1ABI, address: position, functionName: 'challengePeriod' }),
		readWithFallback(
			() => client.readContract({ abi: ERC20ABI, address: collateral, functionName: 'balanceOf', args: [position] }),
			0n,
			'collateral.balanceOf'
		),
		client.readContract({ abi: PositionV1ABI, address: position, functionName: 'limit' }),
		client.readContract({ abi: PositionV1ABI, address: position, functionName: 'limitForClones' }),
		client.readContract({ abi: PositionV1ABI, address: position, functionName: 'minted' }),
		client.readContract({ abi: PositionV1ABI, address: position, functionName: 'cooldown' }),
	]);

	await ensureToken(context, collateral);

	const isOriginal = normalizeAddress(original) === normalizeAddress(position);

	// V1 deny() sets cooldown = type(uint256).max
	const denied = cooldown === maxUint256;

	// ------------------------------------------------------------------
	// ------------------------------------------------------------------
	// ------------------------------------------------------------------
	// If clone, update original position
	const originalRow = isOriginal ? null : await findPosition(context, original);
	if (originalRow && !isInactive(originalRow)) {
		const [originalLimitForClones, originalAvailableForClones] = await Promise.all([
			client.readContract({ abi: PositionV1ABI, address: original, functionName: 'limit' }),
			client.readContract({ abi: PositionV1ABI, address: original, functionName: 'limitForClones' }),
		]);

		await updatePosition(context, event, original, {
			limitForClones: originalLimitForClones,
			availableForClones: originalAvailableForClones,
		});
	}

	// ------------------------------------------------------------------
	// ------------------------------------------------------------------
	// ------------------------------------------------------------------
	await insertPosition(context, event, {
		chainId: context.chain.id,
		position: normalizeAddress(position),
		version: 1,
		owner: normalizeAddress(owner),
		collateral: normalizeAddress(collateral),
		original: normalizeAddress(original),
		parent: normalizeAddress(original),
		annualInterestPPM,
		availableForClones: denied ? 0n : availableForClones,
		created,
		isOriginal,
		minimumCollateral,
		reserveContribution,
		start: BigInt(start),
		expiration: BigInt(expiration),
		challengePeriod: BigInt(challengePeriod),
		price,
		collateralBalance,
		minted,
		limitForClones: denied ? 0n : limitForClones,
		cooldown: BigInt(cooldown),
		closed: false,
		denied,
		denyDate: 0n,
		updated: created,
	});

	// ------------------------------------------------------------------
	// COMMON

	await context.db
		.insert(CommonEcosystem)
		.values({
			chainId: context.chain.id,
			id: 'MintingHubV1:TotalPositions',
			value: '',
			amount: 1n,
		})
		.onConflictDoUpdate((current) => ({
			amount: current.amount + 1n,
		}));
});

ponder.on('MintingHubV1:ChallengeStarted', async ({ event, context }) => {
	const { client } = context;
	const { MintingHubV1 } = context.contracts;
	const position = event.args.position;

	const [challenges, period, liqPrice] = await Promise.all([
		client.readContract({ abi: MintingHubV1.abi, address: event.log.address, functionName: 'challenges', args: [event.args.number] }),
		client.readContract({ abi: PositionV1ABI, address: position, functionName: 'challengePeriod' }),
		client.readContract({ abi: PositionV1ABI, address: position, functionName: 'price' }),
	]);

	await startChallenge(context, event, {
		version: 1,
		position,
		number: event.args.number,
		challenger: event.args.challenger,
		start: BigInt(challenges[1]),
		duration: BigInt(period),
		size: event.args.size,
		liqPrice,
	});
});

// event ChallengeAverted(address indexed position, uint256 number, uint256 size);
ponder.on('MintingHubV1:ChallengeAverted', async ({ event, context }) => {
	const { client } = context;
	const { MintingHubV1 } = context.contracts;
	const position = event.args.position;

	const [challenges, cooldown, liqPrice, challenge] = await Promise.all([
		client.readContract({ abi: MintingHubV1.abi, address: event.log.address, functionName: 'challenges', args: [event.args.number] }),
		client.readContract({ abi: PositionV1ABI, address: position, functionName: 'cooldown' }),
		client.readContract({ abi: PositionV1ABI, address: position, functionName: 'price' }),
		findChallenge(context, position, event.args.number),
	]);

	await recordBid(context, event, challenge, {
		bidType: 'Averted',
		bid: (liqPrice * event.args.size) / BigInt(10 ** 18),
		price: liqPrice,
		filledSize: event.args.size,
		acquiredCollateral: 0n,
		isFinished: challenges[3] === 0n,
	});

	await updatePosition(context, event, position, { cooldown: BigInt(cooldown) });
});

ponder.on('MintingHubV1:ChallengeSucceeded', async ({ event, context }) => {
	const { client } = context;
	const { MintingHubV1 } = context.contracts;
	const position = event.args.position;
	const { bid, challengeSize, acquiredCollateral } = event.args;

	const [challenges, cooldown, challenge] = await Promise.all([
		client.readContract({ abi: MintingHubV1.abi, address: event.log.address, functionName: 'challenges', args: [event.args.number] }),
		client.readContract({ abi: PositionV1ABI, address: position, functionName: 'cooldown' }),
		findChallenge(context, position, event.args.number),
	]);

	await recordBid(context, event, challenge, {
		bidType: 'Succeeded',
		bid,
		price: challengeSize > 0n ? (bid * BigInt(10 ** 18)) / challengeSize : 0n,
		filledSize: challengeSize,
		acquiredCollateral,
		isFinished: challenges[3] === 0n,
	});

	await updatePosition(context, event, position, { cooldown: BigInt(cooldown) });

	// REVENUE (daily): excess profit, released reserve and covered loss from the tx logs
	await indexMintingRevenue({
		context,
		hub: 'V1',
		kind: 'Challenge',
		hubAddress: event.log.address,
		reporter: event.log.address,
		boundaryTopics: [SUCCEEDED_TOPIC_V1],
		txHash: event.transaction.hash,
		logIndex: event.log.logIndex,
		timestamp: event.block.timestamp,
	});
});
