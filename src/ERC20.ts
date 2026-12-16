import { ponder } from 'ponder:registry';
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
