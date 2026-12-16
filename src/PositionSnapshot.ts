import { PositionV1ABI, PositionV2ABI } from '@frankencoin/zchf';
import { and, eq } from 'ponder';
import { ponder } from 'ponder:registry';
import { Position } from 'ponder:schema';
import { erc20Abi } from 'viem';
import { updatePosition } from './lib/Positions';

/*
Periodic state of open positions, for what events do not report:
- collateral can be transferred to a position directly, without any position event
- availability changes when another position of the same family mints or repays

Runs from the chain head only (`startBlock: 'latest'`), so it adds nothing to the backfill.
A failed call keeps the stored value: nothing is ever replaced by a fallback.
*/

ponder.on('OpenPositions:block', async ({ event, context }) => {
	const open = await context.db.sql
		.select()
		.from(Position)
		.where(and(eq(Position.chainId, context.chain.id), eq(Position.closed, false), eq(Position.denied, false)));

	if (open.length === 0) return;

	// four calls per position, in this order
	const results = await context.client.multicall({
		allowFailure: true,
		contracts: open.flatMap((p) => {
			const abi = p.version === 1 ? PositionV1ABI : PositionV2ABI;
			return [
				{ abi: erc20Abi, address: p.collateral, functionName: 'balanceOf', args: [p.position] },
				{ abi, address: p.position, functionName: 'minted' },
				p.version === 1
					? { abi: PositionV1ABI, address: p.position, functionName: 'limitForClones' }
					: { abi: PositionV2ABI, address: p.original, functionName: 'availableForClones' },
				p.version === 1
					? { abi: PositionV1ABI, address: p.position, functionName: 'limit' }
					: { abi: PositionV2ABI, address: p.position, functionName: 'availableForMinting' },
			];
		}),
	});

	for (const [index, position] of open.entries()) {
		const [balance, minted, availableForClones, last] = results
			.slice(index * 4, index * 4 + 4)
			.map((r) => (r.status === 'success' ? (r.result as bigint) : undefined));

		const next = {
			collateralBalance: balance,
			minted,
			availableForClones,
			...(position.version === 1 ? { limitForClones: last } : { availableForMinting: last }),
		};

		const changed = Object.fromEntries(
			Object.entries(next).filter(([key, value]) => value !== undefined && value !== position[key as keyof typeof next])
		);

		if (Object.keys(changed).length > 0) await updatePosition(context, event, position.position, changed);
	}
});
