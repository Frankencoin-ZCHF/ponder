import { type Context } from 'ponder:registry';
import { CommonEcosystem, EcosystemDaily } from 'ponder:schema';
import { EquityABI, FrankencoinABI } from '@frankencoin/zchf';
import { requireAddress } from './Chain';

type Ctx = Pick<Context, 'db' | 'chain' | 'client'>;
type Ev = { block: { timestamp: bigint } };
type Values = Partial<Omit<typeof EcosystemDaily.$inferInsert, 'chainId' | 'day' | 'updated'>>;

const ONE_DAY_SECONDS = 86400n;

async function writeDay(context: Ctx, event: Ev, values: Values) {
	const updated = event.block.timestamp;
	const day = updated - (updated % ONE_DAY_SECONDS);

	await context.db
		.insert(EcosystemDaily)
		.values({ chainId: context.chain.id, day, updated, ...values })
		.onConflictDoUpdate(() => ({ updated, ...values }));
}

/** Adds to the savings balance of the event's chain and records it for the day. */
export async function recordSavings(context: Ctx, event: Ev, delta: bigint) {
	const balance = await context.db
		.insert(CommonEcosystem)
		.values({ chainId: context.chain.id, id: 'Savings:Balance', value: '', amount: delta })
		.onConflictDoUpdate((current) => ({ amount: current.amount + delta }));

	await writeDay(context, event, { savings: balance.amount });
}

/** Records the equity pool for the day. Home chain only. */
export async function recordEquity(context: Ctx, event: Ev) {
	const chainId = context.chain.id;
	const frankencoin = requireAddress(chainId, 'frankencoin');
	const equity = requireAddress(chainId, 'equity');

	// one query at a time: handlers share a single database connection
	const total = async (id: string) => (await context.db.find(CommonEcosystem, { chainId, id }))?.amount ?? 0n;
	const totalInflow = await total('Equity:BookedProfits');
	const totalOutflow = await total('Equity:BookedLosses');
	const earningsPerFPS = await total('Equity:EarningsPerFPS');

	const [totalEquity, fpsTotalSupply, fpsPrice] = await Promise.all([
		context.client.readContract({ abi: FrankencoinABI, address: frankencoin, functionName: 'equity' }),
		context.client.readContract({ abi: EquityABI, address: equity, functionName: 'totalSupply' }),
		context.client.readContract({ abi: EquityABI, address: equity, functionName: 'price' }),
	]);

	await writeDay(context, event, { totalInflow, totalOutflow, totalEquity, fpsTotalSupply, fpsPrice, earningsPerFPS });
}
