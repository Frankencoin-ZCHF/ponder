import { StablecoinBridgeV1ABI } from '@frankencoin/zchf';
import { type Context } from 'ponder:registry';
import { StablecoinBridgeHistory, StablecoinBridgeStatus } from 'ponder:schema';
import { Address, Hash } from 'viem';
import { normalizeAddress } from '../utils/format';

type BridgeAction = {
	bridge: Address;
	token: Address;
	version: 1 | 2;
	kind: 'Mint' | 'Burn' | 'Credit' | 'Payout';
	account: Address;
	amount: bigint; // in ZCHF units
};

type BridgeLog = {
	log: { logIndex: number };
	block: { number: bigint; timestamp: bigint };
	transaction: { hash: Hash; from: Address };
};

export async function indexStablecoinBridge(context: Context, event: BridgeLog, action: BridgeAction) {
	const { db, client, chain } = context;
	const { version, kind, amount } = action;
	const bridge = normalizeAddress(action.bridge);

	// Read instead of summing up the logs, so that direct token transfers to a V1 bridge cannot skew it.
	// `minted()` exists in V1 and V2.
	const minted = await client.readContract({
		address: bridge,
		abi: StablecoinBridgeV1ABI,
		functionName: 'minted',
	});

	await db.insert(StablecoinBridgeHistory).values({
		chainId: chain.id,
		txHash: event.transaction.hash,
		logIndex: event.log.logIndex,
		bridge,
		kind,
		account: normalizeAddress(action.account),
		txFrom: normalizeAddress(event.transaction.from),
		amount,
		minted,
		created: event.block.timestamp,
		blockheight: event.block.number,
	});

	const delta = {
		mintVolume: kind === 'Mint' ? amount : 0n,
		burnVolume: kind === 'Burn' ? amount : 0n,
		creditVolume: kind === 'Credit' ? amount : 0n,
		payoutVolume: kind === 'Payout' ? amount : 0n,
		mintCounter: kind === 'Mint' ? 1n : 0n,
		burnCounter: kind === 'Burn' ? 1n : 0n,
		creditCounter: kind === 'Credit' ? 1n : 0n,
		payoutCounter: kind === 'Payout' ? 1n : 0n,
	};

	await db
		.insert(StablecoinBridgeStatus)
		.values({
			chainId: chain.id,
			bridge,
			token: normalizeAddress(action.token),
			version,
			updated: event.block.timestamp,
			minted,
			...delta,
		})
		.onConflictDoUpdate((current) => ({
			updated: event.block.timestamp,
			minted,
			mintVolume: current.mintVolume + delta.mintVolume,
			burnVolume: current.burnVolume + delta.burnVolume,
			creditVolume: current.creditVolume + delta.creditVolume,
			payoutVolume: current.payoutVolume + delta.payoutVolume,
			mintCounter: current.mintCounter + delta.mintCounter,
			burnCounter: current.burnCounter + delta.burnCounter,
			creditCounter: current.creditCounter + delta.creditCounter,
			payoutCounter: current.payoutCounter + delta.payoutCounter,
		}));
}
