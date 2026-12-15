import { decodeEventLog, encodeAbiParameters, keccak256, parseAbi, toEventSelector } from 'viem';
import type { Address, Hex, Log } from 'viem';

// Chainlink CCIP v1.6 OnRamp event (topic 0x192442a2...). The message is decoded with its ABI, so the receiver is found
// wherever it sits, no matter how long `data` or the other dynamic fields are.
const CCIPMessageSentV16ABI = parseAbi([
	'event CCIPMessageSent(uint64 indexed destChainSelector, uint64 indexed sequenceNumber, ((bytes32 messageId,uint64 sourceChainSelector,uint64 destChainSelector,uint64 sequenceNumber,uint64 nonce) header,address sender,bytes data,bytes receiver,bytes extraArgs,address feeToken,uint256 feeTokenAmount,uint256 feeValueJuels,(address sourcePoolAddress,bytes destTokenAddress,bytes extraData,uint256 amount,bytes destExecData)[] tokenAmounts) message)',
]);

export const CCIPMessageSentV16Topic = toEventSelector(CCIPMessageSentV16ABI[0]);

/**
 * Returns the EVM recipient for a matching CCIP v1.6 message, if this log is one.
 *
 * Only a message from `sender` (the contract that emitted the Frankencoin transfer event) whose receiver hashes to the
 * indexed `to` of that event counts. Anything else in the transaction is skipped and never throws.
 */
export function getCCIPV16Recipient(
	log: Pick<Log, 'topics' | 'data'>,
	targetChain: bigint,
	indexedRecipient: Hex,
	sender: Address
): Address | undefined {
	if (log.topics[0] !== CCIPMessageSentV16Topic) return undefined;
	if (log.topics[1] === undefined || BigInt(log.topics[1]) !== targetChain) return undefined;

	let message;
	try {
		({
			args: { message },
		} = decodeEventLog({ abi: CCIPMessageSentV16ABI, topics: log.topics, data: log.data }) as never);
	} catch {
		return undefined;
	}
	if (message.sender.toLowerCase() !== sender.toLowerCase()) return undefined;

	// EVM receivers are abi.encode(address), 32 bytes; the indexed `to` column only represents EVM addresses.
	const receiver = message.receiver.toLowerCase();
	if (receiver.length !== 2 + 64 || !receiver.startsWith('0x' + '0'.repeat(24))) return undefined;

	const recipient = `0x${receiver.slice(-40)}` as Address;
	const recipientHash = keccak256(encodeAbiParameters([{ type: 'address' }], [recipient]));
	if (recipientHash.toLowerCase() !== indexedRecipient.toLowerCase()) return undefined;
	return recipient;
}
