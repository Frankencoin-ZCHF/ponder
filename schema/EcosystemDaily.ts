import { onchainTable, primaryKey } from 'ponder';

// End of day state per chain, one row per day with activity. A handler writes only its own chain, so the result does
// not depend on the order in which chains are indexed. `/ecosystem/daily` combines the chains.
// A column is null where the day had no event for it: readers carry the previous value forward.
export const EcosystemDaily = onchainTable(
	'EcosystemDaily',
	(t) => ({
		chainId: t.integer().notNull(),
		day: t.bigint().notNull(), // unix timestamp of 00:00 UTC
		updated: t.bigint().notNull(),

		savings: t.bigint(), // saved on this chain, without accruing interest

		// home chain only
		totalInflow: t.bigint(), // profits booked into equity, accumulated
		totalOutflow: t.bigint(), // losses booked into equity, accumulated
		totalEquity: t.bigint(),
		fpsTotalSupply: t.bigint(),
		fpsPrice: t.bigint(), // smart contract price
		earningsPerFPS: t.bigint(), // accumulated
	}),
	(table) => ({
		pk: primaryKey({
			columns: [table.chainId, table.day],
		}),
	})
);
