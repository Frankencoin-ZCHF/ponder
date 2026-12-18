import { onchainTable, primaryKey } from 'ponder';

// ERC20 metadata, written once per token. Other tables reference tokens by address only.
export const Token = onchainTable(
	'Token',
	(t) => ({
		chainId: t.integer().notNull(),
		address: t.hex().notNull(),
		name: t.text().notNull(),
		symbol: t.text().notNull(),
		decimals: t.integer().notNull(),
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.address] }),
	})
);
