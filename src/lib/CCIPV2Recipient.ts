import { bytesToHex, decodeEventLog, hexToBytes, parseAbi, toEventSelector } from 'viem';
import type { Address, Hex, Log } from 'viem';
import { matchesRecipient } from './CCIPRecipientHash';

// Chainlink CCIP v2 OnRamp event:
// https://docs.chain.link/ccip/evm/api-reference/v2.0.0/events#ccipmessagesent
// The receipt and verifier fields complete the ABI, even though only
// encodedMessage is needed to find the recipient.
const CCIPMessageSentV2ABI = parseAbi([
	'event CCIPMessageSent(uint64 indexed destChainSelector,address indexed sender,bytes32 indexed messageId,address feeToken,uint256 tokenAmountBeforeTokenPoolFees,bytes encodedMessage,(address issuer,uint32 destGasLimit,uint32 destBytesOverhead,uint256 feeTokenAmount,bytes extraArgs)[] receipts,bytes[] verifierBlobs)',
]);

const CCIPMessageSentV2Topic = toEventSelector(CCIPMessageSentV2ABI[0]);

/**
 * Returns the EVM recipient for a matching CCIP v2 message, if this log is one.
 *
 * `sender` is the contract that called the router, i.e. the one that emitted the Frankencoin transfer event.
 * Anything else is skipped and never throws: the topics can be set by any contract, so a log that claims to be ours
 * but cannot be decoded must not stop the indexer.
 */
export function getCCIPV2Recipient(
	log: Pick<Log, 'topics' | 'data'>,
	targetChain: bigint,
	indexedRecipient: Hex,
	sender: Address
): Address | undefined {
	if (log.topics[0] !== CCIPMessageSentV2Topic) return undefined;
	if (log.topics[1] === undefined || BigInt(log.topics[1]) !== targetChain) return undefined;
	if (log.topics[2] === undefined || BigInt(log.topics[2]) !== BigInt(sender)) return undefined;

	let message;
	try {
		const { args } = decodeEventLog({ abi: CCIPMessageSentV2ABI, topics: log.topics, data: log.data });
		message = hexToBytes(args.encodedMessage);
	} catch {
		return undefined;
	}

	// MessageV1Codec wire format:
	// https://github.com/smartcontractkit/chainlink-ccip/blob/main/chains/evm/contracts/libraries/MessageV1Codec.sol
	// Version (1), source/destination selectors (8 each), message number (8),
	// gas limits (4 each), finality (4), CCV/executor hash (32).
	if (message[0] !== 1) {
		// Unknown codec version: cannot be parsed, fall back to the older decoders.
		console.warn(`Unsupported CCIP v2 message version ${message[0]}, recipient not decoded`);
		return undefined;
	}
	if (message.length < 69) return undefined;
	const encodedTargetChain = BigInt(bytesToHex(message.slice(9, 17)));
	if (encodedTargetChain !== targetChain) return undefined;

	// Next come length-prefixed onRamp, offRamp and sender addresses, then receiver.
	let offset = 69;
	for (let i = 0; i < 3; i++) {
		const length = message[offset];
		if (length === undefined || offset + 1 + length > message.length) {
			return undefined;
		}
		offset += 1 + length;
	}

	const receiverLength = message[offset];
	if (receiverLength === undefined || offset + 1 + receiverLength > message.length) {
		return undefined;
	}
	if (receiverLength !== 20) return undefined; // The indexed `to` column represents EVM addresses only.

	const recipient = bytesToHex(message.slice(offset + 1, offset + 1 + receiverLength)) as Address;
	return matchesRecipient(recipient, indexedRecipient) ? recipient : undefined;
}
