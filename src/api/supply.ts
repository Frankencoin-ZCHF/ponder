// Cross-chain supply history from the sparse per-chain daily rows.

export interface SupplyRow {
	chainId: number;
	day: bigint;
	supply: bigint;
	minted: bigint;
	burned: bigint;
}

export interface SupplyPoint {
	day: number;
	total: bigint;
	minted: bigint;
	burned: bigint;
	/** supply per chain, carried forward over days without activity */
	chains: Record<number, bigint>;
}

/**
 * Returns one point per day on which any chain changed. With `from`, the state carried into
 * that day is included, so the first point is complete.
 */
export function buildSupplyHistory(rows: SupplyRow[], from = 0, to = Number.MAX_SAFE_INTEGER): SupplyPoint[] {
	const sorted = [...rows].sort((a, b) => (a.day === b.day ? a.chainId - b.chainId : a.day < b.day ? -1 : 1));
	const latest: Record<number, bigint> = {};
	const points: SupplyPoint[] = [];

	for (let i = 0; i < sorted.length; ) {
		const day = sorted[i]!.day;
		let minted = 0n;
		let burned = 0n;

		for (; i < sorted.length && sorted[i]!.day === day; i++) {
			const row = sorted[i]!;
			latest[row.chainId] = row.supply;
			minted += row.minted;
			burned += row.burned;
		}

		if (Number(day) > to) break;
		if (Number(day) < from) continue;

		const total = Object.values(latest).reduce((a, b) => a + b, 0n);
		points.push({ day: Number(day), total, minted, burned, chains: { ...latest } });
	}

	return points;
}

export type SupplyInterval = 'day' | 'week' | 'month';

/** Start of the period a day belongs to. Weeks start on Monday (UTC). */
function periodStart(day: number, interval: SupplyInterval): number {
	if (interval === 'day') return day;
	if (interval === 'week') return day - ((Math.floor(day / 86_400) + 3) % 7) * 86_400;
	const date = new Date(day * 1000);
	return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000;
}

/** Merges points into periods: supply is taken at the end of the period, flows are summed. */
export function downsample(points: SupplyPoint[], interval: SupplyInterval): SupplyPoint[] {
	if (interval === 'day') return points;
	const periods = new Map<number, SupplyPoint>();

	for (const point of points) {
		const day = periodStart(point.day, interval);
		const previous = periods.get(day);
		periods.set(day, {
			...point,
			day,
			minted: point.minted + (previous?.minted ?? 0n),
			burned: point.burned + (previous?.burned ?? 0n),
		});
	}

	return [...periods.values()];
}
