import type { Address, Hex, Log } from 'viem';
import { matchesRecipient } from './CCIPRecipientHash';

// Chainlink CCIP v1.2/v1.5 OnRamp event `CCIPSendRequested`
const CCIPSendRequestedTopic = '0xd0c3c799bf9e2639de44391e7f524d229b2b55f5b1ea94b2bf7da42f7243dddd';

// 0x prefix, 3 preceding 32-byte slots, 12 bytes of zero padding before the address
const RECEIVER_OFFSET = 2 + 64 * 3 + 24;

/** Returns the EVM recipient for a matching CCIP v1.2/v1.5 message, if this log is one. Never throws. */
export function getCCIPV12Recipient(log: Pick<Log, 'topics' | 'data'>, indexedRecipient: Hex): Address | undefined {
	if (log.topics[0] !== CCIPSendRequestedTopic) return undefined;

	const extracted = log.data.slice(RECEIVER_OFFSET, RECEIVER_OFFSET + 40);
	if (!/^[0-9a-fA-F]{40}$/.test(extracted)) return undefined;

	const recipient = `0x${extracted.toLowerCase()}` as Address;
	return matchesRecipient(recipient, indexedRecipient) ? recipient : undefined;
}
