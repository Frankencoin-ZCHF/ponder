import { index, onchainTable, primaryKey } from 'ponder';

// Minting positions and their history, for both hub versions (`version` = 1 | 2).

export const Position = onchainTable(
	'Position',
	(t) => ({
		chainId: t.integer().notNull(),
		position: t.hex().notNull(),
		version: t.integer().notNull(),
		owner: t.hex().notNull(),
		collateral: t.hex().notNull(), // metadata in `Token`
		original: t.hex().notNull(),
		parent: t.hex().notNull(), // V1: same as original

		// terms, fixed at creation
		created: t.bigint().notNull(),
		isOriginal: t.boolean().notNull(),
		minimumCollateral: t.bigint().notNull(),
		reserveContribution: t.integer().notNull(),
		annualInterestPPM: t.integer(), // V1 only
		riskPremiumPPM: t.integer(), // V2 only
		start: t.bigint().notNull(),
		expiration: t.bigint().notNull(),
		challengePeriod: t.bigint().notNull(),

		// state
		price: t.bigint().notNull(),
		collateralBalance: t.bigint().notNull(),
		minted: t.bigint().notNull(),
		limitForClones: t.bigint().notNull(),
		availableForClones: t.bigint().notNull(),
		availableForMinting: t.bigint(), // V2 only
		cooldown: t.bigint().notNull(),
		closed: t.boolean().notNull(),
		denied: t.boolean().notNull(),
		denyDate: t.bigint().notNull(),
		updated: t.bigint().notNull(), // timestamp of the last change
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.position] }),
		owner: index().on(table.owner),
		collateral: index().on(table.collateral),
		status: index().on(table.closed, table.denied),
	})
);

// Separate from `Position`: a position emits events before the hub announces it with PositionOpened.
export const PositionCounter = onchainTable(
	'PositionCounter',
	(t) => ({
		chainId: t.integer().notNull(),
		position: t.hex().notNull(),
		ownerTransfers: t.bigint().notNull(),
		mintingUpdates: t.bigint().notNull(),
		challengesStarted: t.bigint().notNull(),
		bidsAverted: t.bigint().notNull(),
		bidsSucceeded: t.bigint().notNull(),
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.position] }),
	})
);

export const PositionOwnerTransfer = onchainTable(
	'PositionOwnerTransfer',
	(t) => ({
		chainId: t.integer().notNull(),
		position: t.hex().notNull(),
		count: t.bigint().notNull(),
		version: t.integer().notNull(),
		txHash: t.hex().notNull(),
		created: t.bigint().notNull(),
		previousOwner: t.hex().notNull(),
		newOwner: t.hex().notNull(),
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.position, table.count] }),
		newOwner: index().on(table.newOwner),
	})
);

export const MintingUpdate = onchainTable(
	'MintingUpdate',
	(t) => ({
		chainId: t.integer().notNull(),
		position: t.hex().notNull(),
		count: t.bigint().notNull(),
		version: t.integer().notNull(),
		txHash: t.hex().notNull(),
		created: t.bigint().notNull(),
		owner: t.hex().notNull(),
		isClone: t.boolean().notNull(),
		collateral: t.hex().notNull(),
		size: t.bigint().notNull(),
		price: t.bigint().notNull(),
		minted: t.bigint().notNull(),
		sizeAdjusted: t.bigint().notNull(),
		priceAdjusted: t.bigint().notNull(),
		mintedAdjusted: t.bigint().notNull(),
		annualInterestPPM: t.integer().notNull(),
		basePremiumPPM: t.integer(), // V2 only
		riskPremiumPPM: t.integer(), // V2 only
		reserveContribution: t.integer().notNull(),
		feeTimeframe: t.bigint().notNull(), // seconds, position durations have no upper limit
		feePPM: t.integer().notNull(),
		feePaid: t.bigint().notNull(),
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.position, table.count] }),
		owner: index().on(table.owner),
		created: index().on(table.created),
	})
);

export const Challenge = onchainTable(
	'Challenge',
	(t) => ({
		chainId: t.integer().notNull(),
		position: t.hex().notNull(),
		number: t.bigint().notNull(), // numbered per hub
		version: t.integer().notNull(),
		txHash: t.hex().notNull(),
		challenger: t.hex().notNull(),
		start: t.bigint().notNull(),
		created: t.bigint().notNull(),
		duration: t.bigint().notNull(),
		size: t.bigint().notNull(),
		liqPrice: t.bigint().notNull(),
		bids: t.bigint().notNull(),
		filledSize: t.bigint().notNull(),
		acquiredCollateral: t.bigint().notNull(),
		status: t.text().notNull(), // 'Active' | 'Success'
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.position, table.number] }),
		status: index().on(table.status),
		challenger: index().on(table.challenger),
	})
);

export const ChallengeBid = onchainTable(
	'ChallengeBid',
	(t) => ({
		chainId: t.integer().notNull(),
		position: t.hex().notNull(),
		number: t.bigint().notNull(),
		numberBid: t.bigint().notNull(),
		version: t.integer().notNull(),
		txHash: t.hex().notNull(),
		bidder: t.hex().notNull(),
		created: t.bigint().notNull(),
		bidType: t.text().notNull(), // 'Averted' | 'Succeeded'
		bid: t.bigint().notNull(),
		price: t.bigint().notNull(),
		filledSize: t.bigint().notNull(),
		acquiredCollateral: t.bigint().notNull(),
		challengeSize: t.bigint().notNull(),
	}),
	(table) => ({
		pk: primaryKey({ columns: [table.chainId, table.position, table.number, table.numberBid] }),
		bidder: index().on(table.bidder),
	})
);
