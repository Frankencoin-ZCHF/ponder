import type { Address, Hex, Log } from 'viem';
import { getCCIPV12Recipient } from './CCIPV12Recipient';
import { getCCIPV16Recipient } from './CCIPV16Recipient';
import { getCCIPV2Recipient } from './CCIPV2Recipient';

/**
 * Finds the recipient of a cross transfer in the logs of its transaction (CCIP v2, v1.6, then v1.2/v1.5).
 *
 * The sender controls which other logs the transaction holds, so no log content may stop the indexer.
 */
export function getCCIPRecipient(
	logs: Pick<Log, 'topics' | 'data'>[],
	targetChain: bigint,
	indexedRecipient: Hex,
	sender: Address
): Address | undefined {
	for (const log of logs) {
		const recipient = getCCIPV2Recipient(log, targetChain, indexedRecipient, sender);
		if (recipient !== undefined) return recipient;
	}
	for (const log of logs) {
		const recipient = getCCIPV16Recipient(log, targetChain, indexedRecipient, sender);
		if (recipient !== undefined) return recipient;
	}
	for (const log of logs) {
		const recipient = getCCIPV12Recipient(log, indexedRecipient);
		if (recipient !== undefined) return recipient;
	}
	return undefined;
}
