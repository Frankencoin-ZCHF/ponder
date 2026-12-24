# V2 architecture: Ponder indexer and API

Updated 2026-12-16. Branch `refactor/v2-architecture` in both `ponder` and `api`.

The app is out of scope: it will be rebuilt and migrated separately, so the backend may change shapes freely.

## Decisions

- V1 and V2 positions are one set of tables.
- Every table is keyed by `chainId`. Minting, savings and positions can be added to further chains by configuration.
- Full transfer history is kept for ZCHF on all chains, and for FPS and FCS.
- Token metadata is stored once and referenced by address.
- No version prefix on endpoints. The new backend is deployed separately and consumers migrate when it is ready.

## Indexer (implemented on this branch)

| Area | Change |
|---|---|
| Positions | `Position`, `MintingUpdate`, `Challenge`, `ChallengeBid`, `PositionOwnerTransfer`, `PositionCounter` replace 12 per-version tables. No ZCHF or collateral metadata columns |
| Tokens | `Token`, written when first seen |
| Aggregates | `PositionAggregate(History)` per chain and version, maintained incrementally. Also follows denials and lead rate changes |
| Supply | `TokenSupplyDaily` with supply, minted and burned per day. Replaces `ERC20TotalSupply`, `ERC20Mint`, `ERC20Burn` |
| Change tracking | `SyncState (chainId, domain, version, blockNumber, blockHash)` |
| Open positions | Snapshot every 5 mainnet blocks: collateral balance, minted, availability. Writes only changes |
| Savings rate | Taken from indexed lead rate state instead of one RPC call per savings event |
| Multi-chain | Addresses resolve through the event's chain (`src/lib/Chain.ts`) |
| Indexes | Owner, collateral, status, account and transfer columns |
| Ponder | 0.18.10, needs Node 22.12 or newer. On first start it migrates `ponder_sync` to `ponder_rpc_cache_1` |
| Endpoints | `/state`, `/tokens`, `/positions` (addresses), `/positions/details`, `/supply/{zchf,fps,fcs}?interval=day\|week\|month`, `/ecosystem/daily`. No `/sql`: arbitrary public queries could tie up the database |

### Consequences for consumers

- `CommonEcosystem` has one row per chain and key. A protocol total is the **sum over chains**. Sidechain profit and loss stays on its chain's row, and the settlement on mainnet deducts the mainnet re-emission.
- Running counters (transfer references, profit/loss, trades) count per chain. They no longer depend on the order in which chains are indexed, so they work as cursors.
- `limitForPosition` and `availableForPosition` are not stored: `collateralBalance * price / 1e18`, minus `minted`.
- `annualInterestPPM` of a V2 position is the current base rate plus `riskPremiumPPM`.
- A closed or denied position has no availability: `availableForClones`, `availableForMinting` and, for V1, `limitForClones` are stored as 0 when it closes or is denied, and the snapshot no longer refreshes it. Before, these kept the value of the last event, and `closed` stayed false for positions denied without a later minting update.
- A new full reindex is required.

### Verification so far

A run over mainnet positions, savings, profit and loss, and FPS/FCS transfers on Ponder 0.18.10 matched production on all 293 positions, 1647 minting updates, 34 challenges, 58 bids and 540 owner transfers. The only differences were two collateral balances, where the new value matches the chain. Sidechains and the remaining contracts need a full run.

## Getting indexer state into the API

**Long poll `/state`.** The API calls `/state?since=<ETag>&wait=<seconds>` (at most 60) with the ETag of its last response. The indexer answers at once if the `SyncState` rows differ from it, otherwise as soon as they change (checked every 500 ms, one shared loop for all waiting requests) or after `wait` with the unchanged state. The API then refetches only the domains whose row differs. Without `since`, `/state` returns the current rows at once.

During backfill the state changes with almost every batch, so the API should long poll only once Ponder's own `/ready` returns 200, and poll slowly before that. Data reaches the database once per polling interval of a chain: 12 s on mainnet, 4 s on Arbitrum and Base, 30 s on Polygon, Optimism and Gnosis.

`/sql` and its live queries are disabled, because anyone could send expensive queries to the public endpoint. A webhook from the indexer is not proposed either. Indexing functions run again on every reindex and reorg, so calls would repeat; a slow receiver would stall indexing; lost calls would need their own retry; and the API would need an authenticated inbound endpoint.

### Sync classes

| Class | Examples | Rule |
|---|---|---|
| Small mutable tables | positions, challenges, minters, bridges | Refetch whole when the domain changes |
| Append-only logs | minting updates, transfers, savings activity | Per-chain cursor, overlap for reorgs, upsert by key |
| Derived or price-dependent | collateral stats, ratios, value locked | Recompute in the API |

### Cache rules

- One job per dataset, never two at once. One failure does not stall the others.
- Read all pages. A truncated page is an error. Several tables already exceed the 1000-row page.
- Swap in a complete snapshot. On failure keep the last good one and expose its age.
- A redeploy (blocks moving back further than a reorg) resets cursors and caches.
- Not ready until the first load is complete.

## Analytics and reports

`EcosystemDaily (chainId, day)` replaces `AnalyticDailyLog` and `AnalyticTransactionLog`. A handler writes only its own chain: the old logs summed all chains while indexing, so old rows contained later data of other chains. `/ecosystem/daily` sums the chains at query time and computes the rolling 365-day earnings. Inflow and outflow are what the home chain booked into equity; sidechain results appear when they are settled. Telegram equity alerts move to `EquityTrade` (API, open).

**Balances and earnings are not reduced to days.** `ERC20Balance` keeps every transfer, and `FrankencoinProfitLoss` keeps every profit and loss with its per-FPS amount. A holder's earnings depend on the balance at the moment of each event, so a daily table would give wrong results when both happen on one day. The daily table only holds protocol values, such as the year-end price used to value a balance.

**Earnings checkpoints (built).** At each FPS or FCS transfer the indexer stores what the holder has earned so far (`EarningsAccount`, `EarningsCheckpoint`, `EarningsIndex`), in exact log order. `/report/:address?token=fps1|fcs|combined` serves the yearly report from them.

Checked on 2026-12-16 against an independent replay of the chain logs: all 989 holder accounts and all 4076 profit and loss events match exactly. For 12 sampled addresses, yearly earnings, balances and values equal the live API's, except for the one transaction so far with both a profit and an FPS transfer (`0x3be29ae3...`): the profit comes first in the log, so it belongs to the sender. The live API credits the receiver with 1.31 ZCHF.

## API (next)

1. Sync layer: poll `/state`, one job per dataset, paginated reads.
2. Move to the new tables. Sum `CommonEcosystem` over chains.
3. Drop the per-minute position RPC calls and the Postgres copy of total supply; both now come from the indexer.
4. Slim endpoints: address lists, detail on demand, paginated transfers instead of the full list.
5. Persisted Telegram cursors, so alerts survive the reindex and restarts.

## Open

- `scripts/verify-onchain.ts` is stale (old tables), to be fixed later.
- The daily log 1000-row limit is solved by this update (paginated reads in the API), no separate patch.
