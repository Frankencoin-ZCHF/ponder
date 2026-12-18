import { ERC20ABI, MintingHubV2ABI } from '@frankencoin/zchf';
import { ponder } from 'ponder:registry';
import { CommonEcosystem } from 'ponder:schema';
import { getAbiItem, maxUint256, toEventSelector } from 'viem';
import { findChallenge, recordBid, startChallenge } from './lib/Challenges';
import { indexMintingRevenue } from './lib/MintingRevenue';
import { findPosition, insertPosition, isInactive, updatePosition } from './lib/Positions';
import { ensureToken } from './lib/Token';
import { normalizeAddress } from './utils/format';
import { resolvePositionOwner } from './utils/ownership';
import { readWithFallback } from './utils/rpc';

const SUCCEEDED_TOPIC_V2 = toEventSelector(getAbiItem({ abi: MintingHubV2ABI, name: 'ChallengeSucceeded' }));
const FORCED_SALE_TOPIC_V2 = toEventSelector(getAbiItem({ abi: MintingHubV2ABI, name: 'ForcedSale' }));

/*
Events

MintingHubV2:PositionOpened
MintingHubV2:ChallengeStarted
MintingHubV2:ChallengeAverted
MintingHubV2:ChallengeSucceeded
MintingHubV2:ForcedSale
*/

// event PositionOpened(address indexed owner, address indexed position, address original, address collateral);
ponder.on('MintingHubV2:PositionOpened', async ({ event, context }) => {
	const { client } = context;
	const { PositionV2 } = context.contracts;

	// ------------------------------------------------------------------
	// FROM EVENT & TRANSACTION
	const { owner, position, collateral } = event.args;
	const parent = event.args.original;

	const created: bigint = event.block.timestamp;

	const isOriginal: boolean = normalizeAddress(parent) === normalizeAddress(position);
	const isClone: boolean = !isOriginal;

	// ------------------------------------------------------------------
	// CONST + CHANGEABLE (all independent, fetch in parallel)
	const [
		original,
		minimumCollateral,
		riskPremiumPPM,
		reserveContribution,
		start,
		expiration,
		challengePeriod,
		limitForClones,
		collateralBalance,
		price,
		availableForClones,
		availableForMinting,
		minted,
		cooldown,
	] = await Promise.all([
		client.readContract({ abi: PositionV2.abi, address: position, functionName: 'original' }),
		client.readContract({ abi: PositionV2.abi, address: position, functionName: 'minimumCollateral' }),
		client.readContract({ abi: PositionV2.abi, address: position, functionName: 'riskPremiumPPM' }),
		client.readContract({ abi: PositionV2.abi, address: position, functionName: 'reserveContribution' }),
		client.readContract({ abi: PositionV2.abi, address: position, functionName: 'start' }),
		client.readContract({ abi: PositionV2.abi, address: position, functionName: 'expiration' }),
		client.readContract({ abi: PositionV2.abi, address: position, functionName: 'challengePeriod' }),
		client.readContract({ abi: PositionV2.abi, address: position, functionName: 'limit' }),
		readWithFallback(
			() => client.readContract({ abi: ERC20ABI, address: collateral, functionName: 'balanceOf', args: [position] }),
			0n,
			'collateral.balanceOf'
		),
		client.readContract({ abi: PositionV2.abi, address: position, functionName: 'price' }),
		// availableForClones() reads collateral.balanceOf(this) internally, and availableForMinting() on a
		// clone delegates to the original's availableForClones(). A collateral that reverts on balanceOf
		// makes both views revert, so they are treated as untrusted reads. Every other view is storage-only.
		readWithFallback(
			() => client.readContract({ abi: PositionV2.abi, address: position, functionName: 'availableForClones' }),
			0n,
			'position.availableForClones'
		),
		readWithFallback(
			() => client.readContract({ abi: PositionV2.abi, address: position, functionName: 'availableForMinting' }),
			0n,
			'position.availableForMinting'
		),
		client.readContract({ abi: PositionV2.abi, address: position, functionName: 'minted' }),
		client.readContract({ abi: PositionV2.abi, address: position, functionName: 'cooldown' }),
	]);

	await ensureToken(context, collateral);

	// V2 deny() sets cooldown = type(uint40).max
	const denied = BigInt(cooldown) === maxUint256;

	// ------------------------------------------------------------------
	// ------------------------------------------------------------------
	// ------------------------------------------------------------------
	// If clone, update original position
	const originalRow = isClone ? await findPosition(context, original) : null;
	if (originalRow && !isInactive(originalRow)) {
		// Same collateral dependency as above: these views revert if the family's collateral reverts on balanceOf.
		const [originalAvailableForClones, originalAvailableForMinting] = await Promise.all([
			readWithFallback(
				() => client.readContract({ abi: PositionV2.abi, address: original, functionName: 'availableForClones' }),
				0n,
				'original.availableForClones'
			),
			readWithFallback(
				() => client.readContract({ abi: PositionV2.abi, address: original, functionName: 'availableForMinting' }),
				0n,
				'original.availableForMinting'
			),
		]);

		await updatePosition(context, event, original, {
			availableForClones: originalAvailableForClones,
			availableForMinting: originalAvailableForMinting,
		});
	}

	// ------------------------------------------------------------------
	// ------------------------------------------------------------------
	// ------------------------------------------------------------------
	// When a position is opened via CloneHelper, event.args.owner is still the CloneHelper address.
	await insertPosition(context, event, {
		chainId: context.chain.id,
		position: normalizeAddress(position),
		version: 2,
		owner: await resolvePositionOwner(context.chain.id, normalizeAddress(owner), normalizeAddress(position), event.transaction.hash, client),
		collateral: normalizeAddress(collateral),
		original: normalizeAddress(original),
		parent: normalizeAddress(parent),
		riskPremiumPPM,
		availableForClones: denied ? 0n : availableForClones,
		availableForMinting: denied ? 0n : availableForMinting,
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
		limitForClones,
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
			id: 'MintingHubV2:TotalPositions',
			value: '',
			amount: 1n,
		})
		.onConflictDoUpdate((current) => ({
			amount: current.amount + 1n,
		}));
});

ponder.on('MintingHubV2:ChallengeStarted', async ({ event, context }) => {
	const { client } = context;
	const { MintingHubV2, PositionV2 } = context.contracts;
	const position = event.args.position;

	const [challenges, period, liqPrice] = await Promise.all([
		client.readContract({ abi: MintingHubV2.abi, address: event.log.address, functionName: 'challenges', args: [event.args.number] }),
		client.readContract({ abi: PositionV2.abi, address: position, functionName: 'challengePeriod' }),
		client.readContract({ abi: PositionV2.abi, address: position, functionName: 'price' }),
	]);

	await startChallenge(context, event, {
		version: 2,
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
ponder.on('MintingHubV2:ChallengeAverted', async ({ event, context }) => {
	const { client } = context;
	const { MintingHubV2, PositionV2 } = context.contracts;
	const position = event.args.position;

	const [challenges, cooldown, liqPrice, challenge] = await Promise.all([
		client.readContract({ abi: MintingHubV2.abi, address: event.log.address, functionName: 'challenges', args: [event.args.number] }),
		client.readContract({ abi: PositionV2.abi, address: position, functionName: 'cooldown' }),
		client.readContract({ abi: PositionV2.abi, address: position, functionName: 'price' }),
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

ponder.on('MintingHubV2:ChallengeSucceeded', async ({ event, context }) => {
	const { client } = context;
	const { MintingHubV2, PositionV2 } = context.contracts;
	const position = event.args.position;
	const { bid, challengeSize, acquiredCollateral } = event.args;

	const [challenges, cooldown, challenge] = await Promise.all([
		client.readContract({ abi: MintingHubV2.abi, address: event.log.address, functionName: 'challenges', args: [event.args.number] }),
		client.readContract({ abi: PositionV2.abi, address: position, functionName: 'cooldown' }),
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
		hub: 'V2',
		kind: 'Challenge',
		hubAddress: event.log.address,
		reporter: event.log.address,
		boundaryTopics: [SUCCEEDED_TOPIC_V2, FORCED_SALE_TOPIC_V2],
		txHash: event.transaction.hash,
		logIndex: event.log.logIndex,
		timestamp: event.block.timestamp,
	});
});

// event ForcedSale(address pos, uint256 amount, uint256 priceE36MinusDecimals);
// Only a bad-debt sale (proceeds < minted, all collateral sold) reports Loss + reserve release, both from the position.
ponder.on('MintingHubV2:ForcedSale', async ({ event, context }) => {
	await indexMintingRevenue({
		context,
		hub: 'V2',
		kind: 'ForcedSale',
		hubAddress: event.log.address,
		reporter: event.args.pos,
		boundaryTopics: [SUCCEEDED_TOPIC_V2, FORCED_SALE_TOPIC_V2],
		txHash: event.transaction.hash,
		logIndex: event.log.logIndex,
		timestamp: event.block.timestamp,
	});
});
