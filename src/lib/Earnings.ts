import { Event, type Context } from 'ponder:registry';
import { CommonEcosystem, EarningsAccount, EarningsCheckpoint } from 'ponder:schema';
import { Address, zeroAddress } from 'viem';
import { normalizeAddress } from '../utils/format';
import { chainAddresses } from './Chain';

/**
 * Settles a holder's earnings before their FPS or FCS balance changes. Events of a chain arrive in
 * log order, so a profit or loss earlier in the same transaction counts for the old balance and a
 * later one for the new balance.
 */
export async function indexEarnings(event: Event<'ERC20:Transfer'>, context: Context<'ERC20:Transfer'>) {
	const chainId = context.chain.id;
	const token = normalizeAddress(event.log.address);
	const { equity, fcs } = chainAddresses(chainId);
	if (![equity, fcs].some((a) => a && normalizeAddress(a) === token)) return;

	const from = normalizeAddress(event.args.from);
	const to = normalizeAddress(event.args.to);
	const value = event.args.value;

	const running = await context.db.find(CommonEcosystem, { chainId, id: 'Equity:EarningsPerFPS' });
	const index = running?.amount ?? 0n;

	const changes = new Map<Address, bigint>();
	if (from !== zeroAddress) changes.set(from, -value);
	if (to !== zeroAddress) changes.set(to, (changes.get(to) ?? 0n) + value);

	for (const [account, change] of changes) {
		const previous = await context.db.find(EarningsAccount, { chainId, token, account });

		const state = {
			balance: (previous?.balance ?? 0n) + change,
			index,
			earnedScaled: previous ? previous.earnedScaled + previous.balance * (index - previous.index) : 0n,
		};

		await context.db
			.insert(EarningsAccount)
			.values({ chainId, token, account, ...state })
			.onConflictDoUpdate(() => state);

		await context.db.insert(EarningsCheckpoint).values({
			chainId,
			token,
			account,
			blockNumber: event.block.number,
			logIndex: event.log.logIndex,
			created: event.block.timestamp,
			txHash: event.transaction.hash,
			...state,
		});
	}
}
