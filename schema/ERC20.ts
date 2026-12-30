import { index, onchainTable, primaryKey } from 'ponder';

// Keep pairs even after the explicit allowance reaches zero.
export const FrankencoinAllowance = onchainTable(
	'FrankencoinAllowance',
	(t) => ({
		chainId: t.integer().notNull(),
		token: t.text().notNull(),
		tokenAddress: t.hex().notNull(),
		owner: t.hex().notNull(),
		spender: t.hex().notNull(),
		amount: t.bigint().notNull(),
		updated: t.bigint().notNull(),
		txHash: t.hex().notNull(),
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.owner, table.chainId, table.spender, table.tokenAddress] }),
		spender: index().on(table.spender, table.chainId, table.owner, table.tokenAddress),
	})
);

export const FrankencoinApproval = onchainTable(
	'FrankencoinApproval',
	(t) => ({
		chainId: t.integer().notNull(),
		token: t.text().notNull(),
		tokenAddress: t.hex().notNull(),
		blockNumber: t.bigint().notNull(),
		logIndex: t.integer().notNull(),
		owner: t.hex().notNull(),
		spender: t.hex().notNull(),
		amount: t.bigint().notNull(),
		created: t.bigint().notNull(),
		txHash: t.hex().notNull(),
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.blockNumber, table.logIndex] }),
		owner: index().on(table.owner, table.created),
		spender: index().on(table.spender, table.created),
	})
);

// status

export const ERC20Status = onchainTable(
	'ERC20Status',
	(t) => ({
		chainId: t.integer().notNull(), // chain id
		token: t.hex().notNull(), // token contract
		updated: t.bigint().notNull(), // latest timestamp
		mint: t.bigint().notNull(), // counters
		burn: t.bigint().notNull(), // counters
		balance: t.bigint().notNull(), // counters
		supply: t.bigint().notNull(), // amount of tokens
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.token] }),
	})
);

// supply history: one row per day with a mint or burn, per chain and token

export const TokenSupplyDaily = onchainTable(
	'TokenSupplyDaily',
	(t) => ({
		chainId: t.integer().notNull(),
		token: t.hex().notNull(),
		day: t.bigint().notNull(), // unix timestamp of 00:00 UTC
		supply: t.bigint().notNull(), // at the end of the day
		minted: t.bigint().notNull(), // during the day
		burned: t.bigint().notNull(), // during the day
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.token, table.day] }),
	})
);

// balance indexing

export const ERC20Balance = onchainTable(
	'ERC20Balance',
	(t) => ({
		chainId: t.integer().notNull(),
		txHash: t.hex().notNull(),
		token: t.hex().notNull(),
		created: t.bigint().notNull(),
		blockheight: t.bigint().notNull(),
		count: t.bigint().notNull(),
		from: t.hex().notNull(),
		to: t.hex().notNull(),
		amount: t.bigint().notNull(),
		balanceFrom: t.bigint().notNull(),
		balanceTo: t.bigint().notNull(),
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.token, table.count] }),
		from: index().on(table.chainId, table.token, table.from),
		to: index().on(table.chainId, table.token, table.to),
	})
);

export const ERC20BalanceMapping = onchainTable(
	'ERC20BalanceMapping',
	(t) => ({
		chainId: t.integer().notNull(),
		token: t.hex().notNull(),
		updated: t.bigint().notNull(),
		account: t.hex().notNull(),
		mint: t.bigint().notNull(),
		burn: t.bigint().notNull(),
		balance: t.bigint().notNull(),
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.token, table.account] }),
	})
);
