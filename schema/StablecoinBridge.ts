import { onchainTable, index } from 'ponder';

export const StablecoinBridgeEvent = onchainTable('StablecoinBridgeEvent', (t) => ({
 id: t.text().primaryKey(),
 chainId: t.integer().notNull(),
 bridge: t.hex().notNull(),
 kind: t.text().notNull(),
 account: t.hex().notNull(),
 sender: t.hex().notNull(),
 amount: t.bigint().notNull(),
 decimals: t.integer().notNull(),
 issuanceDelta: t.bigint().notNull(),
 created: t.bigint().notNull(),
 blockNumber: t.bigint().notNull(),
 blockHash: t.hex().notNull(),
 txHash: t.hex().notNull(),
 logIndex: t.integer().notNull(),
}), (t) => ({
 bridgeTime: index().on(t.bridge, t.created),
 accountTime: index().on(t.account, t.created),
}));

export const StablecoinBridgeState = onchainTable('StablecoinBridgeState', (t) => ({
 bridge: t.hex().primaryKey(),
 minted: t.bigint().notNull(),
 grossMinted: t.bigint().notNull(),
 grossBurned: t.bigint().notNull(),
 credited: t.bigint().notNull(),
 paidOut: t.bigint().notNull(),
 count: t.bigint().notNull(),
 blockNumber: t.bigint().notNull(),
 created: t.bigint().notNull(),
}));
