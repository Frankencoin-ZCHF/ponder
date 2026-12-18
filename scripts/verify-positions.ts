#!/usr/bin/env tsx
/**
 * Compares the v2 position tables of a new indexer with the per-version tables of the current one.
 *
 * Usage:
 *   NEW_URL=http://localhost:42069 OLD_URL=https://ponder.frankencoin.com npx tsx scripts/verify-positions.ts
 */

const NEW_URL = process.env.NEW_URL ?? 'http://localhost:42069';
const OLD_URL = process.env.OLD_URL ?? 'https://ponder.frankencoin.com';

type Row = Record<string, unknown>;

async function fetchAll(url: string, entity: string, fields: string, where = ''): Promise<Row[]> {
	const items: Row[] = [];
	let after = '';

	for (;;) {
		const res = await fetch(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				query: `{ ${entity}(limit: 1000${where}${after}) { items { ${fields} } pageInfo { endCursor hasNextPage } } }`,
			}),
		});
		const json = (await res.json()) as { errors?: unknown; data: Record<string, any> };
		if (json.errors) throw new Error(`${url} ${entity}: ${JSON.stringify(json.errors)}`);

		const page = json.data[entity];
		items.push(...page.items);
		if (!page.pageInfo.hasNextPage) return items;
		after = `, after: "${page.pageInfo.endCursor}"`;
	}
}

const POSITION =
	'position owner collateral original created isOriginal denied closed minimumCollateral reserveContribution start expiration challengePeriod price collateralBalance minted limitForClones cooldown';
const UPDATE =
	'position count created owner isClone collateral size price minted sizeAdjusted priceAdjusted mintedAdjusted annualInterestPPM reserveContribution feeTimeframe feePPM feePaid';
const CHALLENGE = 'position number challenger start duration size liqPrice bids filledSize acquiredCollateral status';
const BID = 'position number numberBid bidder bidType bid price filledSize acquiredCollateral challengeSize';
const TRANSFER = 'position count previousOwner newOwner';

const CHECKS = [
	{ name: 'positions', table: 'positions', v1: 'mintingHubV1PositionV1s', v2: 'mintingHubV2PositionV2s', fields: POSITION, key: ['position'] },
	{ name: 'minting updates', table: 'mintingUpdates', v1: 'mintingHubV1MintingUpdateV1s', v2: 'mintingHubV2MintingUpdateV2s', fields: UPDATE, key: ['position', 'count'] },
	{ name: 'challenges', table: 'challenges', v1: 'mintingHubV1ChallengeV1s', v2: 'mintingHubV2ChallengeV2s', fields: CHALLENGE, key: ['position', 'number'] },
	{ name: 'bids', table: 'challengeBids', v1: 'mintingHubV1ChallengeBidV1s', v2: 'mintingHubV2ChallengeBidV2s', fields: BID, key: ['position', 'number', 'numberBid'] },
	{ name: 'owner transfers', table: 'positionOwnerTransfers', v1: 'mintingHubV1OwnerTransfersV1s', v2: 'mintingHubV2OwnerTransfersV2s', fields: TRANSFER, key: ['position', 'count'] },
];

async function main() {
	let failed = false;

	for (const check of CHECKS) {
		const [fresh, v1, v2] = await Promise.all([
			fetchAll(NEW_URL, check.table, check.fields, ', where: { chainId: 1 }'),
			fetchAll(OLD_URL, check.v1, check.fields),
			fetchAll(OLD_URL, check.v2, check.fields),
		]);
		const old = [...v1, ...v2];

		const keyOf = (row: Row) => check.key.map((k) => String(row[k]).toLowerCase()).join(':');
		const newRows = new Map(fresh.map((row) => [keyOf(row), row]));
		const oldKeys = new Set(old.map(keyOf));

		const missing = old.filter((row) => !newRows.has(keyOf(row))).length;
		const extra = fresh.filter((row) => !oldKeys.has(keyOf(row))).length;
		const diffs = new Map<string, string[]>();

		for (const before of old) {
			const after = newRows.get(keyOf(before));
			if (!after) continue;
			for (const field of check.fields.split(' ')) {
				if (String(before[field]).toLowerCase() === String(after[field]).toLowerCase()) continue;
				diffs.set(field, [...(diffs.get(field) ?? []), `${keyOf(before)} old=${before[field]} new=${after[field]}`]);
			}
		}

		console.log(`${check.name}: old ${old.length}, new ${fresh.length}, missing ${missing}, extra ${extra}`);
		for (const [field, list] of diffs) console.log(`  ${field}: ${list.length} differ, e.g. ${list[0]}`);
		if (missing || extra || diffs.size) failed = true;
	}

	process.exit(failed ? 1 : 0);
}

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
