# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Overview

Ponder-based blockchain indexer for Frankencoin (ZCHF). Indexes events from Ethereum mainnet and 7 L2s (Polygon, Arbitrum, Optimism, Base, Avalanche, Gnosis, Sonic) and exposes data via a GraphQL API.

**Ponder:** 0.18.10 · **ABIs/addresses:** `@frankencoin/zchf`  
**Deployments:** `ponder.frankencoin.com` (main) · `ponder.test.frankencoin.com` (test)

## Environment

Create `.env.local` from `.env.example`:

| Variable                  | Default | Description                                                               |
| ------------------------- | ------- | ------------------------------------------------------------------------- |
| `ALCHEMY_RPC_KEY`         | —       | **Required.** Alchemy API key for all RPC endpoints                       |
| `DATABASE_URL`            | —       | Postgres URL. Omit to use SQLite                                          |
| `PORT`                    | `42069` | Server port                                                               |
| `MAX_REQUESTS_PER_SECOND` | `10`    | RPC rate limit                                                            |
| `POLLING_INTERVAL_MS`     | `30000` | Block polling interval (ms)                                               |
| `ENABLE_TRANSACTION_LOG`  | `false` | Set `true` to write `AnalyticTransactionLog` / `AnalyticDailyLog` entries |

## Commands

```bash
yarn dev          # Development with live reload (disables UI)
yarn dev:ui       # Development with Ponder UI
yarn start        # Production
yarn codegen      # Regenerate types after schema/config changes
yarn typecheck    # TypeScript check
yarn lint         # ESLint
```

## Architecture

### Config (`ponder.config.ts`)

Single config file. Chain settings (RPC, rate limit, polling, block ranges, start blocks) are in the exported `config` object. Contracts are defined in `createConfig({ contracts: ... })`.

- **Stablecoin swap bridges:** V2 is indexed from its events. V1 emits none, so it is derived from source stablecoin transfers (`StablecoinBridgeV1In` / `V1Out`). Ponder keeps only one `filter` per event and contract, so each direction needs its own entry. Retired bridges stay commented out.
- **Start blocks are critical** — wrong start blocks cause full-chain scans. Check `ponder.config.ts` before adding contracts.
- `ethGetLogsBlockRange`: 5000 for most chains, 10000 for Arbitrum (fast blocks).
- Factory-discovered contracts: positions from `PositionOpened` on MintingHub, `AmplifiedPosition` clones from `AmplifiedPositionCreated` on `UniswapAmplifier`.
- **FCS/governance contracts** (`FCS`, `MinterGovernance`, `MainnetVotes` on mainnet; `MinterGovernance`, `BridgedVotes` on all 7 L2s) share one `startFCSGovernance` block per chain — same deploy tx via `GovernanceFactory`. ABIs and addresses come from `@frankencoin/zchf`, not vendored locally.

### Schema (`schema/` → `ponder.schema.ts`)

Each schema file owns a domain. All are re-exported from `ponder.schema.ts`. Tables use `onchainTable()` with composite primary keys including `chainId` for multichain support.

**Table name limit:** 45 characters (Ponder 0.16 constraint).

### Event Handlers (`src/`)

File names mirror schema files. Pattern:

```typescript
ponder.on('Contract:EventName', async ({ event, context }) => {
	const { db, client, chain } = context;
	// context.client is locked to the event's source chain
	// For cross-chain reads, use the pre-configured mainnetClient from ponder.config.ts
});
```

### Helper Libraries (`src/lib/`)

**`TransactionLog.ts` — `updateTransactionLog()`**

- Computes analytics snapshots: supply, equity, savings, lead rates, net earnings
- **Gated by `ENABLE_TRANSACTION_LOG=true`** — returns immediately if not set
- Also skips non-mainnet chains (mainnet only)
- All call sites are active; the env guard is the single on/off switch

**`ERC20MintBurn.ts` — `indexERC20MintBurn()`**

- Called on every `ERC20:Transfer` event; filters for mint (`from == 0x0`) and burn (`to == 0x0`)
- Writes: `ERC20Status`, `TokenSupplyDaily`, `ERC20BalanceMapping`
- `TokenSupplyDaily` feeds `/supply/:token` (`src/api/supply.ts`)

**`ERC20Balance.ts` — `indexERC20Balance()`**

- Tracks transfer history and per-account balance snapshots

## Key Tables

| Table                                                  | Purpose                                                                                      |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `Position` / `PositionCounter`                         | Current state and event counters of all positions, V1 and V2 (`version`)                      |
| `MintingUpdate`, `Challenge`, `ChallengeBid`, `PositionOwnerTransfer` | Position history, both versions                                               |
| `PositionAggregate` / `PositionAggregateHistory`       | Incremental totals per chain and version                                                     |
| `Token`                                                | ERC20 metadata, referenced by address                                                        |
| `SyncState`                                            | Change marker per chain and domain, what consumers subscribe to                              |
| `TokenSupplyDaily`                                     | Supply, minted and burned per day, chain and token                                           |
| `ERC20Status` / `ERC20Balance` / `ERC20BalanceMapping` | Token counters, full transfer history, current balances                                      |
| `AnalyticTransactionLog` / `AnalyticDailyLog`          | Analytics snapshots (only with `ENABLE_TRANSACTION_LOG=true`)                                |
| `StablecoinBridgeStatus` / `StablecoinBridgeHistory`   | Swap bridge state and per-log history, amounts in ZCHF units. V1 history is approximate      |
| `CommonEcosystem`                                      | Key-value counters, one row per chain and key. Protocol totals are the sum over chains       |
| `FCSWrapped`/`FCSDeposit`/etc.                         | FCS (ERC-4626 vault wrapping Equity 1:1) events                                              |
| `MinterGovernanceMinterAnnounced`                      | Minter proposals via `MinterGovernance`, all 8 chains                                        |
| `FCSDelegation` / `BridgedVotesReceived`               | FCS vote delegation and CCIP-synced cross-chain vote totals                                  |

## Multi-chain rules

- Every table has `chainId` in its primary key.
- Never assume mainnet in a handler: resolve addresses with `src/lib/Chain.ts` and `context.chain.id`, use `event.log.address` for the emitting contract.
- Every handler that writes data calls `touch()` (`src/lib/SyncState.ts`).
- All `Position` writes go through `src/lib/Positions.ts`, which keeps aggregates and sync state correct.

## Key Patterns

- **Address normalization:** use `normalizeAddress()` from `src/utils/format.ts` — do not inline `.toLowerCase()`.
- **Upserts:** `onConflictDoUpdate((current) => ({ field: current.field + delta }))` — current state is always passed as a callback argument, not read separately.
- **Flat history tables** use `(chainId, updated)` as PK with `onConflictDoUpdate` to handle multiple events in the same block.
- **Schema changes require `yarn codegen`** before TypeScript will accept the new types.
- **Untrusted contract reads** (collateral tokens, third-party oracles) go through `readWithFallback()` from `src/utils/rpc.ts`, never a bare `.catch()`. It returns the fallback only for _permanent_ failures (revert, non-contract, undecodable return) and rethrows _transient_ ones (connectivity, rate limit, timeout) so Ponder retries or restarts from checkpoint instead of persisting a fabricated value. Also wrap Frankencoin views that call into untrusted code internally: `PositionV2.availableForClones()` and `availableForMinting()` read `collateral.balanceOf(this)`, so a collateral that reverts on `balanceOf` makes them revert too. Storage-only views on Frankencoin's own contracts stay unwrapped: a revert there is a bug and must surface.
- **Sanitize untrusted strings and decimals** with `sanitizeText()` / `sanitizeDecimals()` from `src/utils/format.ts` before storing. Postgres rejects NUL bytes, and viem does not range-check `uint8`.
