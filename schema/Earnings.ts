import { index, onchainTable, primaryKey } from 'ponder';

// Earnings of FPS and FCS holders, accumulated in exact log order.
//   index        running sum of profit (or loss) per FPS, 1e18 fixed point
//   earnedScaled running sum of balance * index change, 1e36 fixed point (not rounded, divide when reading)

// one row per Profit/Loss event on the Equity chain
export const EarningsIndex = onchainTable(
	'EarningsIndex',
	(t) => ({
		chainId: t.integer().notNull(),
		blockNumber: t.bigint().notNull(),
		logIndex: t.integer().notNull(),
		created: t.bigint().notNull(),
		index: t.bigint().notNull(),
		price: t.bigint().notNull(), // FPS price at the end of the block
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.blockNumber, table.logIndex] }),
		created: index().on(table.chainId, table.created),
	})
);

// current state per holder
export const EarningsAccount = onchainTable(
	'EarningsAccount',
	(t) => ({
		chainId: t.integer().notNull(),
		token: t.hex().notNull(),
		account: t.hex().notNull(),
		balance: t.bigint().notNull(),
		index: t.bigint().notNull(), // index up to which `earnedScaled` is complete
		earnedScaled: t.bigint().notNull(),
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.token, table.account] }),
	})
);

// the same state after every transfer of the holder
export const EarningsCheckpoint = onchainTable(
	'EarningsCheckpoint',
	(t) => ({
		chainId: t.integer().notNull(),
		token: t.hex().notNull(),
		account: t.hex().notNull(),
		blockNumber: t.bigint().notNull(),
		logIndex: t.integer().notNull(),
		created: t.bigint().notNull(),
		txHash: t.hex().notNull(),
		balance: t.bigint().notNull(),
		index: t.bigint().notNull(),
		earnedScaled: t.bigint().notNull(),
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.token, table.account, table.blockNumber, table.logIndex] }),
		account: index().on(table.chainId, table.account, table.created),
	})
);
