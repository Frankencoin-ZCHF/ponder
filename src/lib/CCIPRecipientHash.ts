import { encodeAbiParameters, keccak256 } from 'viem';
import type { Address, Hex } from 'viem';

/**
 * Whether `recipient` is the one behind the indexed `to` of a Frankencoin cross transfer. The topic is the hash of the
 * receiver bytes as the sender passed them: `abi.encode(address)` or the 20 raw bytes, the bridge accepts both.
 *
 * Any contract can write a log that looks like a CCIP message, so no address from a log is used without this check.
 */
export function matchesRecipient(recipient: Address, indexedRecipient: Hex): boolean {
	const topic = indexedRecipient.toLowerCase();
	return keccak256(encodeAbiParameters([{ type: 'address' }], [recipient])) === topic || keccak256(recipient) === topic;
}
