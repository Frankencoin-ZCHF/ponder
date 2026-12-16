import { LeadrateABI } from '@frankencoin/zchf';
import { type Context } from 'ponder:registry';
import { SavingsStatus } from 'ponder:schema';
import { Address } from 'viem';
import { normalizeAddress } from '../utils/format';

/**
 * Current lead rate of a savings module. Served from indexed state once a RateChanged event
 * has been seen, before that it is read from the chain.
 */
export async function getSavingsRate(context: Pick<Context, 'db' | 'chain' | 'client'>, module: Address): Promise<number> {
	const status = await context.db.find(SavingsStatus, { chainId: context.chain.id, module: normalizeAddress(module) });
	if (status && status.counterRateChanged > 0n) return status.rate;

	return context.client.readContract({ abi: LeadrateABI, address: module, functionName: 'currentRatePPM' });
}
