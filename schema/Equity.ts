import { onchainTable, primaryKey } from 'ponder';

export const EquityDelegation = onchainTable(
	'EquityDelegation',
	(t) => ({
		chainId: t.integer().notNull(),
		owner: t.hex().notNull(),
		delegatedTo: t.hex().notNull(),
	}),
	(table) => ({
		pk: primaryKey({
			columns: [table.chainId, table.owner],
		}),
	})
);

export const EquityTrade = onchainTable(
	'EquityTrade',
	(t) => ({
		chainId: t.integer().notNull(),
		kind: t.text().notNull(),
		count: t.bigint().notNull(),
		trader: t.hex().notNull(),
		amount: t.bigint().notNull(),
		shares: t.bigint().notNull(),
		price: t.bigint().notNull(),
		created: t.bigint().notNull(),
		txHash: t.hex().notNull(),
	}),
	(table) => ({
		pk: primaryKey({
			columns: [table.chainId, table.trader, table.created, table.kind, table.count],
		}),
	})
);

export const EquityTradeChart = onchainTable(
	'EquityTradeChart',
	(t) => ({
		chainId: t.integer().notNull(),
		timestamp: t.bigint().notNull(),
		lastPrice: t.bigint().notNull(),
	}),
	(table) => ({
		pk: primaryKey({
			columns: [table.chainId, table.timestamp],
		}),
	})
);
