import { onchainTable, primaryKey } from 'ponder';

export const CommonEcosystem = onchainTable(
	'CommonEcosystem',
	(t) => ({
		chainId: t.integer().notNull(),
		id: t.text().notNull(),
		value: t.text().notNull(),
		amount: t.bigint().notNull(),
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.id] }),
	})
);
