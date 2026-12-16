import { Event, type Context } from 'ponder:registry';
import { ERC20Status, ERC20BalanceMapping, TokenSupplyDaily } from 'ponder:schema';
import { zeroAddress } from 'viem';
import { normalizeAddress, timestampStartOfDay } from '../utils/format';

export async function indexERC20MintBurn(event: Event<'ERC20:Transfer'>, context: Context<'ERC20:Transfer'>) {
	const token = normalizeAddress(event.log.address);
	const from = normalizeAddress(event.args.from);
	const to = normalizeAddress(event.args.to);
	const value = event.args.value;
	const updated = event.block.timestamp;
	const chainId = context.chain.id;

	// format: in seconds, same as blockchain timestamp
	const date = timestampStartOfDay(parseInt(String(updated)));

	// ### minting tokens ###
	if (from == zeroAddress) {
		// update status
		await context.db
			.insert(ERC20Status)
			.values({
				chainId,
				token,
				updated,
				mint: 1n,
				burn: 0n,
				balance: 0n,
				supply: 0n,
			})
			.onConflictDoUpdate((current) => ({
				updated,
				mint: current.mint + 1n,
			}));

		// update status
		const responseStatus = await context.db.update(ERC20Status, { chainId, token }).set((current) => ({
			supply: current.supply + value,
		}));

		await context.db
			.insert(TokenSupplyDaily)
			.values({ chainId, token, day: BigInt(date), supply: responseStatus.supply, minted: value, burned: 0n })
			.onConflictDoUpdate((current) => ({ supply: responseStatus.supply, minted: current.minted + value }));

		// balance updating
		await context.db
			.insert(ERC20BalanceMapping)
			.values({
				chainId,
				token,
				updated,
				account: to,
				mint: value,
				burn: 0n,
				balance: 0n,
			})
			.onConflictDoUpdate((current) => ({
				mint: current.mint + value,
			}));
	}

	// ### burning tokens ###
	if (event.args.to === zeroAddress) {
		// update counter
		await context.db
			.insert(ERC20Status)
			.values({
				chainId,
				token,
				updated,
				mint: 0n,
				burn: 1n,
				balance: 0n,
				supply: 0n,
			})
			.onConflictDoUpdate((current) => ({
				updated,
				burn: current.burn + 1n,
			}));

		// update status
		const responseStatus = await context.db.update(ERC20Status, { chainId, token }).set((current) => ({
			supply: current.supply - value,
		}));

		await context.db
			.insert(TokenSupplyDaily)
			.values({ chainId, token, day: BigInt(date), supply: responseStatus.supply, burned: value, minted: 0n })
			.onConflictDoUpdate((current) => ({ supply: responseStatus.supply, burned: current.burned + value }));

		// mint burn mapper updating
		await context.db
			.insert(ERC20BalanceMapping)
			.values({
				chainId,
				token,
				account: from,
				updated,
				mint: 0n,
				burn: value,
				balance: 0n,
			})
			.onConflictDoUpdate((current) => ({
				burn: current.burn ? current.burn + value : value,
			}));
	}
}
