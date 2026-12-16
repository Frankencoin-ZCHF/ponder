import { onchainTable, primaryKey } from 'ponder';

// Totals over open positions (not closed, not denied, minted > 0), maintained incrementally.
// annualInterests = (weightedPPM + baseRatePPM * totalMinted) / 1e6

const columns = (t: any) => ({
	chainId: t.integer().notNull(),
	version: t.integer().notNull(),
	updated: t.bigint().notNull(),
	totalMinted: t.bigint().notNull(),
	weightedPPM: t.bigint().notNull(), // sum of minted * position rate (V1: annual, V2: risk premium)
	baseRatePPM: t.integer().notNull(), // V2 lead rate, 0 for V1
	annualInterests: t.bigint().notNull(),
});

export const PositionAggregate = onchainTable('PositionAggregate', columns, (table: any) => ({
	pk: primaryKey({ columns: [table.chainId, table.version] }),
}));

// one row per block with a change
export const PositionAggregateHistory = onchainTable('PositionAggregateHistory', columns, (table: any) => ({
	pk: primaryKey({ columns: [table.chainId, table.version, table.updated] }),
}));
