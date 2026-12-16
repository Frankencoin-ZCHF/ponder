import { and, desc, eq, inArray, replaceBigInts } from 'ponder';
import { db } from 'ponder:api';
import schema from 'ponder:schema';
import { Context, Hono } from 'hono';
import { etag } from 'hono/etag';
import { Address, isAddress } from 'viem';
import { chainAddresses, zchfAddress } from '../lib/Chain';
import { normalizeAddress } from '../utils/format';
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

routes.get('/state', cached, async (c) => json(c, await db.select().from(schema.SyncState)));

routes.get('/tokens', cached, async (c) => {
	const chainId = numberParam(c.req.query('chainId'));
	if (chainId === null) return bad(c, 'invalid chainId');

	const rows = await db
		.select()
		.from(schema.Token)
		.where(chainId === undefined ? undefined : eq(schema.Token.chainId, chainId));
	return json(c, rows);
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

export default routes;
