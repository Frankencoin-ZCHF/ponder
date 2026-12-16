import { StablecoinBridgeV2ABI } from '@frankencoin/zchf';
import { type Context, ponder } from 'ponder:registry';
import { Address } from 'viem';
import { indexStablecoinBridge } from './lib/StablecoinBridge';
import { normalizeAddress } from './utils/format';
import { touch } from './lib/SyncState';

// ### V1: no events, derived from the source stablecoin's transfers into and out of the bridge ###
// A plain transfer to the bridge is indistinguishable from a mint, so history and volumes are approximate.

// V1 source stablecoins have 18 decimals, so the transferred value is the ZCHF amount.
// Zero value transfers are skipped, anyone can emit them.

ponder.on('StablecoinBridgeV1In:Transfer', async ({ event, context }) => {
	await touch(context, event, 'bridges');

	const { from, to, value } = event.args;
	// `burnAndSend(bridge, ...)` transfers from the bridge to itself and is a burn, handled below
	if (value === 0n || normalizeAddress(from) === normalizeAddress(to)) return;

	await indexStablecoinBridge(context, event, {
		bridge: to,
		token: event.log.address,
		version: 1,
		kind: 'Mint',
		account: from,
		amount: value,
	});
});

ponder.on('StablecoinBridgeV1Out:Transfer', async ({ event, context }) => {
	await touch(context, event, 'bridges');

	const { from, to, value } = event.args;
	if (value === 0n) return;

	await indexStablecoinBridge(context, event, {
		bridge: from,
		token: event.log.address,
		version: 1,
		kind: 'Burn',
		account: to,
		amount: value,
	});
});

// ### V2: native events ###

const readSourceToken = (context: Context, bridge: Address) =>
	context.client.readContract({ address: bridge, abi: StablecoinBridgeV2ABI, functionName: 'chf', cache: 'immutable' });

// Credit and Payout are emitted in source stablecoin units
const readDecimalMultiplier = (context: Context, bridge: Address) =>
	context.client.readContract({ address: bridge, abi: StablecoinBridgeV2ABI, functionName: 'decimalMultiplier', cache: 'immutable' });

ponder.on('StablecoinBridgeV2:Mint', async ({ event, context }) => {
	await touch(context, event, 'bridges');

	const bridge = event.log.address;
	await indexStablecoinBridge(context, event, {
		bridge,
		token: await readSourceToken(context, bridge),
		version: 2,
		kind: 'Mint',
		account: event.args.target,
		amount: event.args.amount,
	});
});

ponder.on('StablecoinBridgeV2:Burn', async ({ event, context }) => {
	await touch(context, event, 'bridges');

	const bridge = event.log.address;
	await indexStablecoinBridge(context, event, {
		bridge,
		token: await readSourceToken(context, bridge),
		version: 2,
		kind: 'Burn',
		account: event.args.zchfHolder,
		amount: event.args.amount,
	});
});

ponder.on('StablecoinBridgeV2:Credit', async ({ event, context }) => {
	await touch(context, event, 'bridges');

	const bridge = event.log.address;
	await indexStablecoinBridge(context, event, {
		bridge,
		token: await readSourceToken(context, bridge),
		version: 2,
		kind: 'Credit',
		account: event.args.target,
		amount: event.args.amount * (await readDecimalMultiplier(context, bridge)),
	});
});

ponder.on('StablecoinBridgeV2:Payout', async ({ event, context }) => {
	await touch(context, event, 'bridges');

	const bridge = event.log.address;
	await indexStablecoinBridge(context, event, {
		bridge,
		token: await readSourceToken(context, bridge),
		version: 2,
		kind: 'Payout',
		account: event.args.target,
		amount: event.args.amount * (await readDecimalMultiplier(context, bridge)),
	});
});
