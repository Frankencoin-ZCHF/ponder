import { ponder, Context } from 'ponder:registry';
import { CommonEcosystem, TransferReference } from 'ponder:schema';
import { Address, Hash, Hex, zeroAddress } from 'viem';
import { normalizeAddress } from './utils/format';
import { getCCIPRecipient } from './lib/CCIPRecipient';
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

async function getTargetAddress(
	client: Context['client'],
	hash: Hash,
	targetChain: bigint,
	indexedRecipient: Hex,
	sender: Address
): Promise<Address> {
	const tx = await client.getTransactionReceipt({ hash });
	const recipient = getCCIPRecipient(tx.logs, targetChain, indexedRecipient, sender);

	if (recipient === undefined) {
		console.warn(`No matching CCIP event found in transaction ${hash}, storing zero address`);
		return zeroAddress;
	}

	return normalizeAddress(recipient);
}
