// Daily ecosystem history from the sparse per-chain rows of `EcosystemDaily`.

const ONE_YEAR_SECONDS = 365 * 86_400;

const EQUITY_FIELDS = ['totalInflow', 'totalOutflow', 'totalEquity', 'fpsTotalSupply', 'fpsPrice', 'earningsPerFPS'] as const;

type EquityValues = Record<(typeof EQUITY_FIELDS)[number], bigint>;

export type EcosystemRow = { chainId: number; day: bigint; savings: bigint | null } & {
	[K in keyof EquityValues]: bigint | null;
};

export type EcosystemPoint = EquityValues & {
	day: number;
	totalSavings: bigint;
	/** inflow minus outflow of the last 365 days */
	realizedNetEarnings: bigint;
};

/**
 * Returns one point per day on which any chain changed. Values are carried forward over days without activity,
 * for savings per chain.
 */
export function buildEcosystemHistory(rows: EcosystemRow[], from = 0, to = Number.MAX_SAFE_INTEGER): EcosystemPoint[] {
	const sorted = [...rows].sort((a, b) => (a.day === b.day ? a.chainId - b.chainId : a.day < b.day ? -1 : 1));
	const savings: Record<number, bigint> = {};
	const equity = Object.fromEntries(EQUITY_FIELDS.map((field) => [field, 0n])) as EquityValues;
	const points: EcosystemPoint[] = [];
	let yearAgo = 0; // number of points at least 365 days old

	for (let i = 0; i < sorted.length; ) {
		const day = Number(sorted[i]!.day);
		if (day > to) break;

		for (; i < sorted.length && Number(sorted[i]!.day) === day; i++) {
			const row = sorted[i]!;
			if (row.savings !== null) savings[row.chainId] = row.savings;
			for (const field of EQUITY_FIELDS) equity[field] = row[field] ?? equity[field];
		}

		while (yearAgo < points.length && points[yearAgo]!.day <= day - ONE_YEAR_SECONDS) yearAgo++;
		const base = points[yearAgo - 1];
		const net = equity.totalInflow - equity.totalOutflow;

		points.push({
			day,
			...equity,
			totalSavings: Object.values(savings).reduce((a, b) => a + b, 0n),
			realizedNetEarnings: net - (base ? base.totalInflow - base.totalOutflow : 0n),
		});
	}

	return points.filter((point) => point.day >= from);
}
