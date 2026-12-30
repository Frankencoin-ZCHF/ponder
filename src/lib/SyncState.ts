import { type Context } from 'ponder:registry';
import { SyncState } from 'ponder:schema';

export type SyncDomain =
	| 'allowances'
	| 'amplifier'
	| 'bridges'
	| 'ccip'
	| 'challenges'
	| 'equity'
	| 'fcs'
	| 'leadrate'
	| 'minters'
	| 'positions'
	| 'roller'
	| 'savings'
	| 'tokens'
	| 'transfers'
	| 'votes';

/** Marks a domain as changed on this chain. Every handler that writes data must call it. */
export async function touch(
	context: Pick<Context, 'db' | 'chain'>,
	event: { block: { number: bigint; hash: `0x${string}`; timestamp: bigint } },
	domain: SyncDomain
) {
	const block = { blockNumber: event.block.number, blockHash: event.block.hash, updated: event.block.timestamp };

	await context.db
		.insert(SyncState)
		.values({ chainId: context.chain.id, domain, version: 1n, ...block })
		.onConflictDoUpdate((current) => ({ version: current.version + 1n, ...block }));
}
