import { and, asc, desc, eq, inArray, lte, replaceBigInts } from 'ponder';
import { db } from 'ponder:api';
import schema from 'ponder:schema';
import { Context, Hono } from 'hono';
import { etag } from 'hono/etag';
import { Address, isAddress } from 'viem';
import { chainAddresses, zchfAddress } from '../lib/Chain';
import { normalizeAddress } from '../utils/format';
import { buildEcosystemHistory } from './ecosystem';
import { buildYearlyReport, YearEnd } from './report';
import { createStateWatcher, parseHash, snapshot } from './state';
import { buildSupplyHistory, downsample, SupplyInterval } from './supply';

// Slim read endpoints. All take an optional `chainId`, without it they cover every chain.

const MAX_BATCH = 200;

const routes = new Hono();
// per route, so that the other handlers of the app are unaffected
const cached = etag();

const json = (c: Context, data: unknown) => c.json(replaceBigInts(data, String) as object);
const bad = (c: Context, message: string) => c.json({ error: message }, 400);

/** undefined: not given, null: invalid */
function numberParam(value: string | undefined): number | undefined | null {
	if (value === undefined) return undefined;
	return /^\d{1,15}$/.test(value) ? Number(value) : null;
}

function addressParam(value: string | undefined): Address | undefined | null {
	if (value === undefined) return undefined;
	return isAddress(value, { strict: false }) ? normalizeAddress(value) : null;
}

const STATE_CHECK_MS = 500;
const MAX_WAIT_SECONDS = 60;

// ordered, so that the hash changes only with the content
const readState = async () =>
	snapshot(
		JSON.stringify(
			replaceBigInts(await db.select().from(schema.SyncState).orderBy(asc(schema.SyncState.chainId), asc(schema.SyncState.domain)), String)
		)
	);
const stateWatcher = createStateWatcher(readState, STATE_CHECK_MS);

// `since`: the ETag of the last response. With `wait` (seconds, at most 60) the request returns as soon as the state
// differs from it, or after `wait` with the unchanged state. Without `since` it returns the current state at once.
routes.get('/state', cached, async (c) => {
	const sinceParam = c.req.query('since');
	const since = sinceParam === undefined ? undefined : parseHash(sinceParam);
	const wait = numberParam(c.req.query('wait'));
	if (since === null) return bad(c, 'since must be the ETag of a previous response');
	if (wait === null) return bad(c, 'invalid wait');

	const waitMs = Math.min(wait ?? 0, MAX_WAIT_SECONDS) * 1000;
	const state = since === undefined ? await readState() : await stateWatcher.waitForChange(since, waitMs, c.req.raw.signal);
	return c.body(state.body, 200, { 'Content-Type': 'application/json', ETag: `"${state.hash}"` });
});

routes.get('/tokens', cached, async (c) => {
	const chainId = numberParam(c.req.query('chainId'));
	if (chainId === null) return bad(c, 'invalid chainId');

	const rows = await db
		.select()
		.from(schema.Token)
		.where(chainId === undefined ? undefined : eq(schema.Token.chainId, chainId));
	return json(c, rows);
});

routes.get('/allowances', cached, async (c) => {
	const token = c.req.query('token')?.toUpperCase();
	const owner = addressParam(c.req.query('owner'));
	const spender = addressParam(c.req.query('spender'));
	const chainId = numberParam(c.req.query('chainId'));
	const limit = numberParam(c.req.query('limit') ?? String(MAX_BATCH));
	const offset = numberParam(c.req.query('offset') ?? '0');
	if (owner === null) return bad(c, 'invalid owner');
	if (spender === null) return bad(c, 'invalid spender');
	if (token !== undefined && !['ZCHF', 'FPS', 'FCS'].includes(token)) return bad(c, 'token must be ZCHF, FPS or FCS');
	if (chainId === null) return bad(c, 'invalid chainId');
	if (limit == null || limit < 1 || limit > MAX_BATCH) return bad(c, 'invalid limit');
	if (offset == null) return bad(c, 'invalid offset');

	const a = schema.FrankencoinAllowance;
	const rows = await db
		.select()
		.from(a)
		.where(
			and(
				owner && eq(a.owner, owner),
				spender && eq(a.spender, spender),
				token === undefined ? undefined : eq(a.token, token),
				chainId === undefined ? undefined : eq(a.chainId, chainId)
			)
		)
		.orderBy(asc(a.owner), asc(a.chainId), asc(a.spender), asc(a.tokenAddress))
		.limit(limit + 1)
		.offset(offset);
	return json(c, { items: rows.slice(0, limit), nextOffset: rows.length > limit ? offset + limit : null });
});

// Address list only, details come from /positions/details
routes.get('/positions', cached, async (c) => {
	const chainId = numberParam(c.req.query('chainId'));
	const owner = addressParam(c.req.query('owner'));
	const collateral = addressParam(c.req.query('collateral'));
	const status = c.req.query('status') ?? 'all';

	if (chainId === null) return bad(c, 'invalid chainId');
	if (owner === null || collateral === null) return bad(c, 'invalid address');
	if (!['all', 'open', 'closed', 'denied'].includes(status)) return bad(c, 'invalid status');

	const t = schema.Position;
	const rows = await db
		.select({ chainId: t.chainId, position: t.position })
		.from(t)
		.where(
			and(
				chainId === undefined ? undefined : eq(t.chainId, chainId),
				owner === undefined ? undefined : eq(t.owner, owner),
				collateral === undefined ? undefined : eq(t.collateral, collateral),
				status === 'open' ? and(eq(t.closed, false), eq(t.denied, false)) : undefined,
				status === 'closed' ? eq(t.closed, true) : undefined,
				status === 'denied' ? eq(t.denied, true) : undefined
			)
		)
		.orderBy(desc(t.created));

	return json(c, rows);
});

routes.get('/positions/details', cached, async (c) => {
	const chainId = numberParam(c.req.query('chainId'));
	const addresses = (c.req.query('addresses') ?? '').split(',').filter(Boolean);

	if (chainId === null) return bad(c, 'invalid chainId');
	if (addresses.length === 0 || addresses.length > MAX_BATCH) return bad(c, `give 1 to ${MAX_BATCH} addresses`);
	if (!addresses.every((a) => isAddress(a, { strict: false }))) return bad(c, 'invalid address');

	const t = schema.Position;
	const rows = await db
		.select()
		.from(t)
		.where(and(chainId === undefined ? undefined : eq(t.chainId, chainId), inArray(t.position, addresses.map(normalizeAddress))));

	return json(c, rows);
});

// Supply history of zchf (all chains), fps or fcs
routes.get('/supply/:token', cached, async (c) => {
	const symbol = c.req.param('token');
	const chainId = numberParam(c.req.query('chainId'));
	const from = numberParam(c.req.query('from'));
	const to = numberParam(c.req.query('to'));
	const interval = c.req.query('interval') ?? 'day';

	if (chainId === null || from === null || to === null) return bad(c, 'invalid number');
	if (!['day', 'week', 'month'].includes(interval)) return bad(c, 'interval must be day, week or month');
	if (!['zchf', 'fps', 'fcs'].includes(symbol)) return bad(c, 'token must be zchf, fps or fcs');

	const t = schema.TokenSupplyDaily;
	const chains = await db.selectDistinct({ chainId: t.chainId }).from(t);

	const tokens = chains
		.map((row) => row.chainId)
		.filter((id) => chainId === undefined || id === chainId)
		.flatMap((id) => {
			const address = symbol === 'zchf' ? zchfAddress(id) : chainAddresses(id)[symbol === 'fps' ? 'equity' : 'fcs'];
			return address ? [{ chainId: id, token: normalizeAddress(address) }] : [];
		});

	const rows = (
		await Promise.all(
			tokens.map((k) =>
				db
					.select()
					.from(t)
					.where(and(eq(t.chainId, k.chainId), eq(t.token, k.token)))
			)
		)
	).flat();

	return json(c, downsample(buildSupplyHistory(rows, from, to), interval as SupplyInterval));
});

// Equity pool and savings per day, over all chains
routes.get('/ecosystem/daily', cached, async (c) => {
	const from = numberParam(c.req.query('from'));
	const to = numberParam(c.req.query('to'));

	if (from === null || to === null) return bad(c, 'invalid number');

	// all rows: the values of the first day are carried over from earlier ones
	return json(c, buildEcosystemHistory(await db.select().from(schema.EcosystemDaily), from, to));
});

// FPS/FCS earnings per year of one holder. token: fps1 | fcs | combined
routes.get('/report/:address', cached, async (c) => {
	const account = addressParam(c.req.param('address'));
	const token = c.req.query('token') ?? 'combined';

	if (!account) return bad(c, 'invalid address');
	if (!['fps1', 'fcs', 'combined'].includes(token)) return bad(c, 'token must be fps1, fcs or combined');

	const cp = schema.EarningsCheckpoint;
	const rows = await db
		.select({ chainId: cp.chainId, created: cp.created })
		.from(cp)
		.where(eq(cp.account, account))
		.orderBy(cp.created)
		.limit(1);

	const first = rows[0];
	if (!first) return json(c, []);

	// Equity, and with it every checkpoint, exists on one chain only
	const chainId = first.chainId;
	const { equity, fcs } = chainAddresses(chainId);
	const tokens = [token !== 'fcs' ? equity : undefined, token !== 'fps1' ? fcs : undefined].flatMap((a) =>
		a ? [normalizeAddress(a)] : []
	);

	const now = Math.floor(Date.now() / 1000);
	const firstYear = new Date(Number(first.created) * 1000).getUTCFullYear();
	const lastYear = new Date(now * 1000).getUTCFullYear();

	const years: YearEnd[] = await Promise.all(
		Array.from({ length: lastYear - firstYear + 1 }, async (_, i) => {
			const year = firstYear + i;
			const end = BigInt(Math.min(Date.UTC(year + 1, 0, 1) / 1000 - 1, now));
			const ix = schema.EarningsIndex;
			const trade = schema.EquityTradeChart;

			const [indexRows, tradeRows, checkpoints] = await Promise.all([
				db
					.select()
					.from(ix)
					.where(and(eq(ix.chainId, chainId), lte(ix.created, end)))
					.orderBy(desc(ix.blockNumber), desc(ix.logIndex))
					.limit(1),
				db
					.select()
					.from(trade)
					.where(and(eq(trade.chainId, chainId), lte(trade.timestamp, end)))
					.orderBy(desc(trade.timestamp))
					.limit(1),
				Promise.all(
					tokens.map(async (address) => {
						const found = await db
							.select()
							.from(cp)
							.where(and(eq(cp.chainId, chainId), eq(cp.token, address), eq(cp.account, account), lte(cp.created, end)))
							.orderBy(desc(cp.blockNumber), desc(cp.logIndex))
							.limit(1);
						return found[0];
					})
				),
			]);

			// the price changes with trades and with profits or losses, take whichever came last
			const last = indexRows[0];
			const traded = tradeRows[0];
			const price = traded && (!last || traded.timestamp > last.created) ? traded.lastPrice : (last?.price ?? 0n);

			return { year, index: last?.index ?? 0n, price, checkpoints };
		})
	);

	return json(c, buildYearlyReport(years));
});

export default routes;
