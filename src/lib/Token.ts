import { ERC20ABI } from '@frankencoin/zchf';
import { type Context } from 'ponder:registry';
import { Token } from 'ponder:schema';
import { Address } from 'viem';
import { normalizeAddress, sanitizeDecimals, sanitizeText } from '../utils/format';
import { readWithFallback } from '../utils/rpc';

/** Stores a token's metadata the first time it is seen. No RPC calls for known tokens. */
export async function ensureToken(context: Pick<Context, 'db' | 'chain' | 'client'>, token: Address) {
	const key = { chainId: context.chain.id, address: normalizeAddress(token) };
	if (await context.db.find(Token, key)) return;

	// Collateral is an arbitrary, untrusted ERC20. A permanent failure falls back, a transient one propagates.
	const read = <T>(functionName: 'name' | 'symbol' | 'decimals', fallback: T) =>
		readWithFallback(
			() => context.client.readContract({ abi: ERC20ABI, address: token, functionName, cache: 'immutable' }) as Promise<T>,
			fallback,
			`token.${functionName}`
		);

	const [name, symbol, decimals] = await Promise.all([
		read<string>('name', 'Unreadable'),
		read<string>('symbol', '???'),
		read<number>('decimals', 18),
	]);

	await context.db
		.insert(Token)
		.values({ ...key, name: sanitizeText(name), symbol: sanitizeText(symbol), decimals: sanitizeDecimals(decimals) })
		.onConflictDoNothing();
}
