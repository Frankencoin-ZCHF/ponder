import { ADDRESS } from '@frankencoin/zchf';
import { Address } from 'viem';

// Per-chain address lookup. Handlers must resolve addresses through the event's chain, never a fixed one,
// so that minting, savings and positions can be deployed on further chains by configuration alone.

type Deployment = Partial<Record<string, Address>>;

export function chainAddresses(chainId: number): Deployment {
	return ((ADDRESS as unknown as Record<number, Deployment>)[chainId] ?? {}) as Deployment;
}

export function requireAddress(chainId: number, name: string): Address {
	const address = chainAddresses(chainId)[name];
	if (!address) throw new Error(`No '${name}' deployment on chain ${chainId}`);
	return address;
}

/** Native ZCHF on the home chain, the CCIP bridged token elsewhere. */
export function zchfAddress(chainId: number): Address {
	return chainAddresses(chainId).frankencoin ?? requireAddress(chainId, 'ccipBridgedFrankencoin');
}

/** Equity (FPS) exists on one chain only, the protocol's home chain. */
export function hasEquity(chainId: number): boolean {
	return chainAddresses(chainId).equity !== undefined;
}
