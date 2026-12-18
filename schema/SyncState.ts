import { onchainTable, primaryKey } from 'ponder';

// Change marker per data domain and chain. Consumers refetch a domain when its row differs
// from what they last saw (compare for difference, a reorg can move values backwards).
export const SyncState = onchainTable(
	'SyncState',
	(t) => ({
		chainId: t.integer().notNull(),
		domain: t.text().notNull(),
		version: t.bigint().notNull(),
		blockNumber: t.bigint().notNull(),
		blockHash: t.hex().notNull(),
		updated: t.bigint().notNull(),
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.domain] }),
	})
);
