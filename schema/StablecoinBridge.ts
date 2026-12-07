import { index, onchainTable, primaryKey } from 'ponder';

// All amounts are in ZCHF units (18 decimals), whatever the decimals of the source stablecoin.

// current state, one row per bridge, created on its first activity
export const StablecoinBridgeStatus = onchainTable(
	'StablecoinBridgeStatus',
	(t) => ({
		chainId: t.integer().notNull(),
		bridge: t.hex().notNull(),
		token: t.hex().notNull(), // source stablecoin
		version: t.integer().notNull(),
		updated: t.bigint().notNull(),
		minted: t.bigint().notNull(), // outstanding, as reported by the bridge itself
		mintVolume: t.bigint().notNull(),
		burnVolume: t.bigint().notNull(),
		creditVolume: t.bigint().notNull(), // V2 only
		payoutVolume: t.bigint().notNull(), // V2 only
		mintCounter: t.bigint().notNull(),
		burnCounter: t.bigint().notNull(),
		creditCounter: t.bigint().notNull(),
		payoutCounter: t.bigint().notNull(),
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.bridge] }),
	})
);

// flat history, one row per log
export const StablecoinBridgeHistory = onchainTable(
	'StablecoinBridgeHistory',
	(t) => ({
		chainId: t.integer().notNull(),
		txHash: t.hex().notNull(),
		logIndex: t.integer().notNull(),
		bridge: t.hex().notNull(),
		kind: t.text().notNull(), // Mint, Burn, Credit, Payout
		// V2: the event's target or ZCHF holder. V1: payer of the source coin (Mint) or its receiver (Burn)
		account: t.hex().notNull(),
		txFrom: t.hex().notNull(),
		amount: t.bigint().notNull(),
		minted: t.bigint().notNull(), // outstanding at the end of the block
		created: t.bigint().notNull(),
		blockheight: t.bigint().notNull(),
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.txHash, table.logIndex] }),
		bridgeTime: index().on(table.chainId, table.bridge, table.created),
		account: index().on(table.account),
	})
);
