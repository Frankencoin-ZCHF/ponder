import { ponder } from 'ponder:registry';
import { CommonEcosystem, RollerV2Rolled } from 'ponder:schema';
import { touch } from './lib/SyncState';

ponder.on('RollerV2:Roll', async ({ event, context }) => {
	await touch(context, event, 'roller');

	const { source, collWithdraw, repay, target, collDeposit, mint } = event.args;

	const counter = await context.db
		.insert(CommonEcosystem)
		.values({
			chainId: context.chain.id,
			id: 'RollerV2:RolledCounter',
			value: '',
			amount: 1n,
		})
		.onConflictDoUpdate((current) => ({
			amount: current.amount + 1n,
		}));

	await context.db.insert(RollerV2Rolled).values({
		chainId: context.chain.id,
		created: event.block.timestamp,
		count: counter.amount,
		blockheight: event.block.number,
		owner: event.transaction.from,
		source,
		collWithdraw,
		repay,
		target,
		collDeposit,
		mint,
	});
});
