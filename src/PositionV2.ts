import { ponder } from 'ponder:registry';
import { MintingUpdate, PositionOwnerTransfer } from 'ponder:schema';
import { requireAddress } from './lib/Chain';
import { countPosition, findPosition, isInactive, updatePosition } from './lib/Positions';
import { getSavingsRate } from './lib/SavingsRate';
import { normalizeAddress } from './utils/format';
import { resolvePositionOwner } from './utils/ownership';
import { readWithFallback } from './utils/rpc';

/*
Events

PositionV2:MintingUpdate
PositionV2:PositionDenied
PositionV2:OwnershipTransferred
*/

ponder.on('PositionV2:MintingUpdate', async ({ event, context }) => {
	const { client } = context;
	const { PositionV2 } = context.contracts;

	const { collateral, price, minted } = event.args;
	const positionAddress = event.log.address;

	const position = await findPosition(context, positionAddress);
	if (!position) throw new Error(`PositionV2 ${positionAddress} unknown in MintingUpdate (tx ${event.transaction.hash})`);

	// @dev: https://github.com/Frankencoin-ZCHF/ponder/issues/28
	// Both views read collateral.balanceOf(this) internally (availableForMinting on a clone delegates to the
	// original's availableForClones), so a collateral that reverts on balanceOf makes them revert. Treated as
	// untrusted reads with a 0 fallback; every other position view used here is storage-only.
	const [availableForClones, availableForMinting] = await Promise.all([
		readWithFallback(
			() => client.readContract({ abi: PositionV2.abi, address: position.original, functionName: 'availableForClones' }),
			0n,
			'original.availableForClones'
		),
		readWithFallback(
			() => client.readContract({ abi: PositionV2.abi, address: positionAddress, functionName: 'availableForMinting' }),
			0n,
			'position.availableForMinting'
		),
	]);

	const [cooldown, isClosed, baseRatePPM] = await Promise.all([
		client.readContract({ abi: PositionV2.abi, address: positionAddress, functionName: 'cooldown' }),
		client.readContract({ abi: PositionV2.abi, address: positionAddress, functionName: 'isClosed' }),
		getSavingsRate(context, requireAddress(context.chain.id, 'savingsV2')),
	]);

	const inactive = isInactive({ closed: isClosed, denied: position.denied });

	await updatePosition(context, event, positionAddress, {
		collateralBalance: collateral,
		price,
		minted,
		availableForMinting: inactive ? 0n : availableForMinting,
		availableForClones: inactive ? 0n : availableForClones,
		cooldown: BigInt(cooldown),
		closed: isClosed,
	});

	const count = await countPosition(context, positionAddress, 'mintingUpdates');

	const riskPremiumPPM = position.riskPremiumPPM ?? 0;
	const annualInterestPPM = baseRatePPM + riskPremiumPPM;
	const isClone = !position.isOriginal;

	const OneYear = 60 * 60 * 24 * 365;
	const feeTimeframe = Math.floor(parseInt(position.expiration.toString()) - parseInt(event.block.timestamp.toString()));
	// capped at 100%, like calculateFee() in the contract
	const feePPM = BigInt(Math.min(1_000_000, Math.floor((feeTimeframe * annualInterestPPM) / OneYear)));
	const getFeePaid = (amount: bigint): bigint => (feePPM * amount) / 1_000_000n;

	const resolvedOwner = await resolvePositionOwner(
		context.chain.id,
		normalizeAddress(position.owner),
		normalizeAddress(positionAddress),
		event.transaction.hash,
		client
	);

	const sharedFields = {
		chainId: context.chain.id,
		count,
		version: 2,
		txHash: event.transaction.hash,
		created: event.block.timestamp,
		position: normalizeAddress(position.position),
		owner: resolvedOwner,
		isClone,
		collateral: position.collateral,
		size: collateral,
		price,
		minted,
		annualInterestPPM,
		basePremiumPPM: baseRatePPM,
		riskPremiumPPM: riskPremiumPPM,
		reserveContribution: position.reserveContribution,
		feeTimeframe: BigInt(feeTimeframe),
		feePPM: parseInt(feePPM.toString()),
	};

	const prev =
		count === 1n ? null : await context.db.find(MintingUpdate, { chainId: context.chain.id, position: position.position, count: count - 1n });
	if (count > 1n && !prev) throw new Error(`previous minting update not found.`);

	const mintedAdjusted = minted - (prev?.minted ?? 0n);

	await context.db.insert(MintingUpdate).values({
		...sharedFields,
		sizeAdjusted: collateral - (prev?.size ?? 0n),
		priceAdjusted: price - (prev?.price ?? 0n),
		mintedAdjusted,
		feePaid: mintedAdjusted > 0n ? getFeePaid(mintedAdjusted) : 0n,
	});
});

ponder.on('PositionV2:PositionDenied', async ({ event, context }) => {
	const [cooldown, isClosed] = await Promise.all([
		context.client.readContract({ abi: context.contracts.PositionV2.abi, address: event.log.address, functionName: 'cooldown' }),
		context.client.readContract({ abi: context.contracts.PositionV2.abi, address: event.log.address, functionName: 'isClosed' }),
	]);

	await updatePosition(context, event, event.log.address, {
		cooldown: BigInt(cooldown),
		closed: isClosed,
		denied: true,
		denyDate: event.block.timestamp,
		availableForClones: 0n,
		availableForMinting: 0n,
	});
});

ponder.on('PositionV2:OwnershipTransferred', async ({ event, context }) => {
	const count = await countPosition(context, event.log.address, 'ownerTransfers');

	await context.db
		.insert(PositionOwnerTransfer)
		.values({
			chainId: context.chain.id,
			position: normalizeAddress(event.log.address),
			count,
			version: 2,
			created: event.block.timestamp,
			previousOwner: normalizeAddress(event.args.previousOwner),
			newOwner: normalizeAddress(event.args.newOwner),
			txHash: event.transaction.hash,
		})
		.onConflictDoNothing();

	await updatePosition(context, event, event.log.address, { owner: normalizeAddress(event.args.newOwner) });
});
