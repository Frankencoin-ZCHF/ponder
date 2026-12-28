import { ponder } from 'ponder:registry';
import { MintingUpdate, PositionOwnerTransfer } from 'ponder:schema';
import { countPosition, findPosition, isInactive, updatePosition } from './lib/Positions';
import { normalizeAddress } from './utils/format';

/*
Events

PositionV1:MintingUpdate
PositionV1:PositionDenied
PositionV1:OwnershipTransferred
*/

ponder.on('PositionV1:MintingUpdate', async ({ event, context }) => {
	const { client } = context;

	// event MintingUpdateV1(uint256 collateral, uint256 price, uint256 minted, uint256 limit);
	const { collateral, price, minted, limit } = event.args;
	const positionAddress = event.log.address;

	// position updates (all independent, fetch in parallel)
	const [availableForClones, cooldown, position] = await Promise.all([
		client.readContract({ abi: context.contracts.PositionV1.abi, address: positionAddress, functionName: 'limitForClones' }),
		client.readContract({ abi: context.contracts.PositionV1.abi, address: positionAddress, functionName: 'cooldown' }),
		findPosition(context, positionAddress),
	]);

	if (position) {
		const closed = collateral == 0n;
		const inactive = isInactive({ closed, denied: position.denied });

		await updatePosition(context, event, positionAddress, {
			collateralBalance: collateral,
			price,
			minted,
			limitForClones: inactive ? 0n : limit,
			availableForClones: inactive ? 0n : availableForClones,
			cooldown,
			closed,
		});
	}

	const count = await countPosition(context, positionAddress, 'mintingUpdates');

	let missingPositionData: {
		position: string;
		owner: string;
		original: string;
		expiration: bigint;
		annualInterestPPM: number;
		reserveContribution: number;
		collateral: string;
	};

	// @dev: issue due to "wrong" event sequence within the smart contracts
	if (!position) {
		const [owner, original, expiration, annualInterestPPM, reserveContribution, collateralAddress] = await Promise.all([
			client.readContract({ abi: context.contracts.PositionV1.abi, address: positionAddress, functionName: 'owner' }),
			client.readContract({ abi: context.contracts.PositionV1.abi, address: positionAddress, functionName: 'original' }),
			client.readContract({ abi: context.contracts.PositionV1.abi, address: positionAddress, functionName: 'expiration' }),
			client.readContract({ abi: context.contracts.PositionV1.abi, address: positionAddress, functionName: 'annualInterestPPM' }),
			client.readContract({ abi: context.contracts.PositionV1.abi, address: positionAddress, functionName: 'reserveContribution' }),
			client.readContract({ abi: context.contracts.PositionV1.abi, address: positionAddress, functionName: 'collateral' }),
		]);

		missingPositionData = {
			position: positionAddress,
			owner,
			original,
			expiration,
			annualInterestPPM,
			reserveContribution,
			collateral: collateralAddress,
		};
	} else {
		missingPositionData = {
			position: position.position,
			owner: position.owner,
			original: position.original,
			expiration: position.expiration,
			annualInterestPPM: position.annualInterestPPM ?? 0,
			reserveContribution: position.reserveContribution,
			collateral: position.collateral,
		};
	}

	const getFeeTimeframe = function (): number {
		const OneMonth = 60 * 60 * 24 * 30;
		const secToExp = Math.floor(parseInt(missingPositionData.expiration.toString()) - parseInt(event.block.timestamp.toString()));
		return Math.max(OneMonth, secToExp);
	};

	const getFeePPM = function (): bigint {
		const OneYear = 60 * 60 * 24 * 365;
		const calc: number = (getFeeTimeframe() * missingPositionData.annualInterestPPM) / OneYear;
		// capped at 100%, a mint with a higher fee reverts
		return BigInt(Math.min(1_000_000, Math.floor(calc)));
	};

	const getFeePaid = function (amount: bigint): bigint {
		return (getFeePPM() * amount) / 1_000_000n;
	};

	const owningPosition = normalizeAddress(missingPositionData.position);
	const prev =
		count === 1n ? null : await context.db.find(MintingUpdate, { chainId: context.chain.id, position: owningPosition, count: count - 1n });
	if (count > 1n && !prev) {
		throw new Error(`previous minting update not found: ${owningPosition} #${count} (tx ${event.transaction.hash})`);
	}

	const mintedAdjusted = minted - (prev?.minted ?? 0n);

	await context.db.insert(MintingUpdate).values({
		chainId: context.chain.id,
		count,
		version: 1,
		txHash: event.transaction.hash,
		created: event.block.timestamp,
		position: owningPosition,
		owner: normalizeAddress(missingPositionData.owner),
		isClone: normalizeAddress(missingPositionData.original) !== owningPosition,
		collateral: normalizeAddress(missingPositionData.collateral),
		size: collateral,
		price,
		minted,
		sizeAdjusted: collateral - (prev?.size ?? 0n),
		priceAdjusted: price - (prev?.price ?? 0n),
		mintedAdjusted,
		annualInterestPPM: missingPositionData.annualInterestPPM,
		reserveContribution: missingPositionData.reserveContribution,
		feeTimeframe: BigInt(getFeeTimeframe()),
		feePPM: parseInt(getFeePPM().toString()),
		feePaid: mintedAdjusted > 0n ? getFeePaid(mintedAdjusted) : 0n,
	});
});

ponder.on('PositionV1:PositionDenied', async ({ event, context }) => {
	const cooldown = await context.client.readContract({
		abi: context.contracts.PositionV1.abi,
		address: event.log.address,
		functionName: 'cooldown',
	});

	await updatePosition(context, event, event.log.address, {
		cooldown: BigInt(cooldown),
		denied: true,
		denyDate: event.block.timestamp,
		limitForClones: 0n,
		availableForClones: 0n,
	});
});

ponder.on('PositionV1:OwnershipTransferred', async ({ event, context }) => {
	const count = await countPosition(context, event.log.address, 'ownerTransfers');

	await context.db
		.insert(PositionOwnerTransfer)
		.values({
			chainId: context.chain.id,
			position: normalizeAddress(event.log.address),
			count,
			version: 1,
			created: event.block.timestamp,
			previousOwner: normalizeAddress(event.args.previousOwner),
			newOwner: normalizeAddress(event.args.newOwner),
			txHash: event.transaction.hash,
		})
		.onConflictDoNothing();

	await updatePosition(context, event, event.log.address, { owner: normalizeAddress(event.args.newOwner) });
});
