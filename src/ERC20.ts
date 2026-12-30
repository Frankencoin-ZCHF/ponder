import { ponder } from 'ponder:registry';
import { FrankencoinAllowance, FrankencoinApproval } from 'ponder:schema';
import { chainAddresses, zchfAddress } from './lib/Chain';
import { normalizeAddress } from './utils/format';
import { indexEarnings } from './lib/Earnings';
import { indexERC20Balance } from './lib/ERC20Balance';
import { indexERC20MintBurn } from './lib/ERC20MintBurn';
import { touch } from './lib/SyncState';

ponder.on('ERC20:Transfer', async ({ event, context }) => {
	await touch(context, event, 'tokens');

	await indexEarnings(event, context);
	await indexERC20MintBurn(event, context);
	await indexERC20Balance(event, context, {});
});

function allowanceToken(chainId: number, address: string) {
	const { equity, fcs } = chainAddresses(chainId);
	if (address === equity?.toLowerCase()) return 'FPS';
	if (address === fcs?.toLowerCase()) return 'FCS';
	if (address === normalizeAddress(zchfAddress(chainId))) return 'ZCHF';
}

// The shared ERC20 implementation emits the remaining amount when a finite allowance is spent.
ponder.on('ERC20:Approval', async ({ event, context }) => {
	const chainId = context.chain.id;
	const tokenAddress = normalizeAddress(event.log.address);
	const token = allowanceToken(chainId, tokenAddress);
	if (!token) return;

	await touch(context, event, 'allowances');
	const pair = {
		chainId,
		token,
		tokenAddress,
		owner: normalizeAddress(event.args.owner),
		spender: normalizeAddress(event.args.spender),
	};
	const change = { amount: event.args.value, txHash: event.transaction.hash };
	const latest = { ...change, updated: event.block.timestamp };

	await context.db.insert(FrankencoinApproval).values({
		...pair,
		...change,
		created: event.block.timestamp,
		blockNumber: event.block.number,
		logIndex: event.log.logIndex,
	});
	await context.db.insert(FrankencoinAllowance).values({ ...pair, ...latest }).onConflictDoUpdate(latest);
});
