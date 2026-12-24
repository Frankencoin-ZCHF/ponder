import { ponder, Context } from 'ponder:registry';
import { CommonEcosystem, TransferReference } from 'ponder:schema';
import { Address, Hash, Hex, zeroAddress } from 'viem';
import { normalizeAddress } from './utils/format';
import { getCCIPV2Recipient } from './lib/CCIPV2Recipient';
import { getCCIPV16Recipient } from './lib/CCIPV16Recipient';
import { touch } from './lib/SyncState';

/*
Events

TransferReference
event Transfer(address indexed from, address indexed to, uint256 amount, string ref);
event CrossTransfer(address indexed sender, address indexed from, uint64 toChain, bytes indexed to, uint256 amount, string ref);

CrossChainReference
event Transfer(address indexed from, address indexed to, uint256 amount, string ref);
event CrossTransfer(address indexed sender, address indexed from, uint64 toChain, bytes indexed to, uint256 amount, string ref);

CrossChainERC20
event Transfer(address indexed from, uint64 toChain, bytes indexed to, uint256 value);
*/

ponder.on('TransferReference:CrossTransfer', async ({ event, context }) => {
	await touch(context, event, 'transfers');

	const counter = await context.db
		.insert(CommonEcosystem)
		.values({
			chainId: context.chain.id,
			id: 'TransferReference:Counter',
			value: '',
			amount: 1n,
		})
		.onConflictDoUpdate((current) => ({
			amount: current.amount + 1n,
		}));

	const target = await getTargetAddress(context.client, event.transaction.hash, event.args.toChain, event.args.to, event.log.address);

	await context.db.insert(TransferReference).values({
		chainId: context.chain.id,
		count: counter.amount,
		created: event.block.timestamp,
		txHash: event.transaction.hash,
		sender: normalizeAddress(event.args.sender),
		from: normalizeAddress(event.args.from),
		to: target,
		toBytes: event.args.to,
		targetChain: event.args.toChain,
		amount: event.args.amount,
		reference: event.args.ref,
	});
});

ponder.on(
	'TransferReference:Transfer(address indexed from, address indexed to, uint256 amount, string ref)',
	async ({ event, context }) => {
	await touch(context, event, 'transfers');

		const counter = await context.db
			.insert(CommonEcosystem)
			.values({
				chainId: context.chain.id,
				id: 'TransferReference:Counter',
				value: '',
				amount: 1n,
			})
			.onConflictDoUpdate((current) => ({
				amount: current.amount + 1n,
			}));

		await context.db.insert(TransferReference).values({
			chainId: context.chain.id,
			count: counter.amount,
			created: event.block.timestamp,
			txHash: event.transaction.hash,
			sender: normalizeAddress(event.transaction.from),
			from: normalizeAddress(event.args.from),
			to: normalizeAddress(event.args.to),
			toBytes: '0x', // no bytes
			targetChain: 0n, // mainnet tx with ref
			amount: event.args.amount,
			reference: event.args.ref,
		});
	}
);

ponder.on(
	'TransferReference:Transfer(address indexed from, uint64 toChain, bytes indexed to, uint256 value)',
	async ({ event, context }) => {
	await touch(context, event, 'transfers');

		const counter = await context.db
			.insert(CommonEcosystem)
			.values({
				chainId: context.chain.id,
				id: 'TransferReference:Counter',
				value: '',
				amount: 1n,
			})
			.onConflictDoUpdate((current) => ({
				amount: current.amount + 1n,
			}));

		const target = await getTargetAddress(context.client, event.transaction.hash, event.args.toChain, event.args.to, event.log.address);

		await context.db.insert(TransferReference).values({
			chainId: context.chain.id,
			count: counter.amount,
			created: event.block.timestamp,
			txHash: event.transaction.hash,
			sender: normalizeAddress(event.transaction.from),
			from: normalizeAddress(event.args.from),
			to: target,
			toBytes: event.args.to,
			targetChain: event.args.toChain,
			amount: event.args.value,
			reference: '', // ref is empty string
		});
	}
);

// CCIPSendRequested (CCIP v1.2/v1.5) — recipient at ABI slot index 3
const CCIPSendRequested = '0xd0c3c799bf9e2639de44391e7f524d229b2b55f5b1ea94b2bf7da42f7243dddd';

// @dev: extracts the recipient address from the CCIP event in the same transaction;
// supports CCIP v2 and v1.6 (both decoded and checked against the transfer event), and CCIPSendRequested (v1.2/v1.5, slot 3)
async function getTargetAddress(
	client: Context['client'],
	hash: Hash,
	targetChain: bigint,
	indexedRecipient: Hex,
	sender: Address
): Promise<Address> {
	const tx = await client.getTransactionReceipt({ hash });
	for (const log of tx.logs) {
		const recipient = getCCIPV2Recipient(log, targetChain, indexedRecipient, sender);
		if (recipient !== undefined) return normalizeAddress(recipient);
	}
	for (const log of tx.logs) {
		const recipient = getCCIPV16Recipient(log, targetChain, indexedRecipient, sender);
		if (recipient !== undefined) return normalizeAddress(recipient);
	}

	let slotIndex: number | undefined;
	let logData: string | undefined;

	for (const log of tx.logs) {
		if (log.topics.includes(CCIPSendRequested as never)) {
			slotIndex = 3;
			logData = log.data;
			break;
		}
	}

	if (slotIndex === undefined || !logData) {
		console.warn(`No CCIP event found in transaction ${hash}, storing zero address`);
		return zeroAddress;
	}

	// 2 (0x prefix) + 64*slotIndex (skip preceding 32-byte slots) + 24 (12-byte zero padding before address)
	const offset = 2 + 64 * slotIndex + 24;
	const addressLength = 40;

	if (logData.length < offset + addressLength) {
		throw new Error(
			`Insufficient data in CCIP event for transaction ${hash}: expected at least ${offset + addressLength} chars, got ${logData.length}`
		);
	}

	const extracted = logData.slice(offset, offset + addressLength);

	if (!/^[0-9a-fA-F]{40}$/.test(extracted)) {
		throw new Error(`Invalid address extracted from CCIP data in transaction ${hash}: ${extracted}`);
	}

	return normalizeAddress(`0x${extracted}`);
}
