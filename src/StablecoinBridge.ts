import { StablecoinBridgeV2ABI } from '@frankencoin/zchf';
import { type Context, ponder } from 'ponder:registry';
import { Address } from 'viem';
import { stablecoinBridgesV1 } from '../ponder.config';
import { indexStablecoinBridge } from './lib/StablecoinBridge';
import { normalizeAddress } from './utils/format';

// ### V1: no events, derived from the source stablecoin's transfers into and out of the bridge ###
// A plain transfer to the bridge is indistinguishable from a mint, so history and volumes are approximate.

ponder.on('StablecoinBridgeV1Token:Transfer', async ({ event, context }) => {
	const { from, to, value } = event.args;
	if (value === 0n) return; // anyone can emit zero value transfers

	const bridges: Address[] = (stablecoinBridgesV1[context.chain.id] ?? []).map(normalizeAddress);
	const isMint = bridges.includes(normalizeAddress(to));
	const bridge = isMint ? to : from;
	if (!bridges.includes(normalizeAddress(bridge))) return;

	// V1 source stablecoins have 18 decimals, so the transferred value is the ZCHF amount
	await indexStablecoinBridge(context, event, {
		bridge,
		token: event.log.address,
		version: 1,
		kind: isMint ? 'Mint' : 'Burn',
		account: isMint ? from : to,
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
