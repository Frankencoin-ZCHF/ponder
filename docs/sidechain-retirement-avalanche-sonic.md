# Retiring Avalanche and Sonic: Indexing and Monitoring Plan

Status: brainstorm / proposal. No code changes yet.
Sources: `main/contracts` (`CCIPAdmin.sol`, `BridgedFrankencoin.sol`, `BridgedGovernance.sol`,
`Governance.sol`, `L2Deployer.sol`) and `main/exports/address.config.ts`.

## Context

Avalanche and Sonic are being retired.

- CCIP lane limits are already reduced.
- A proposal is out to remove the lanes completely.
- Once the lanes are removed, ZCHF on those chains is stuck. This is accepted. The amounts are tiny
  and the association can reimburse holders. On-chain total supply (checked 2026-12-02):
  **Avalanche 16.67 ZCHF, Sonic 4.00 ZCHF**.
- Ponder currently indexes both chains and spends resources on chains where nothing happens.
- The ZCHF tokens are whitelisted on the chains' explorers, so they must not look abandoned.
  A minimal tracker or monitor is still needed.

## How the bridge is built (from the contracts)

- **Token pool:** a Chainlink `BurnMintTokenPool` on every L2 (and on mainnet too, see below). It is registered as a minter on
  `BridgedFrankencoin` (see `L2Deployer.sol`). It mints on inbound and burns on outbound.
- **Admin:** the `CCIPAdmin` contract is both the token admin in the `TokenAdminRegistry` and the
  owner of the pool. There is no EOA admin. All actions go through governance:
    - `proposeRemoveChain`, `proposeAddChain`, `proposeRemotePoolUpdate`: 7 day delay, any
      qualified voter can deny.
    - `proposeAdminTransfer`: 21 day delay, any qualified voter can deny.
    - `applyRateLimit`: immediate, any qualified voter. It can only restrict, not mint.
- **Qualified** means holding more than `QUORUM` of `totalVotes()`. On the L2s the votes come from
  `BridgedGovernance`, which is **synced from mainnet through CCIP**.
- **New minters on an L2:**
    - Legacy path: `BridgedFrankencoin.suggestMinter()` costs at least `MIN_FEE`
      (1000 ZCHF) and the fee is collected from the caller on that chain. The period is at least
      `MIN_APPLICATION_PERIOD` (immutable, set at deploy). A qualified voter can deny it with
      `denyMinter()` during that period.
    - FCS path: `MinterGovernance` (`0x4655...e73c`, same address on all L2s). Fee 1200 ZCHF,
      period 60 days, governed by the FCS `BridgedVotes` (`0x3bc9...0DcD`). It is not a minter on
      ZCHF today (`isMinter` is false).
- **`CCIPGovernance`** (`0x3b5f...2fb`) wraps `CCIPAdmin` and uses the same FCS `BridgedVotes`.

### Lane removal and governance are independent

Lane removal (`applyRemoveChain`) only changes the token pool, which gates token transfers
(`lockOrBurn` and `releaseOrMint`). Vote syncs are plain CCIP messages without tokens:

- `GovernanceSender.pushVotes()` on mainnet is permissionless (`external payable`) and sends
  `new Client.EVMTokenAmount[](0)`. The legacy path and the FCS path (`MainnetVotes.pushFCSVotes`)
  work the same way.
- `BridgedGovernance._ccipReceive()` checks only the source chain selector and the sender address.
  It does not depend on the token pool.
- On-chain, the mainnet, Avalanche and Sonic CCIP routers all list each other as supported, and
  both `BridgedGovernance` contracts accept the mainnet `GovernanceSender` (`0xFD23...76EB`).

So after lane removal anyone can still sync votes to Avalanche and Sonic by paying the CCIP fee.
Holders can then propose or veto on the sidechain `CCIPAdmin` and minter contracts, with the same
delays. A sidechain proposal such as `proposeAddChain` still needs the mainnet pool to accept the
lane, and mainnet's own `CCIPAdmin` guards that with the same delays and vetoes.

## On-chain state (2026-12-02)

Read from public RPCs with `cast`.

| Item                                  | State                                                                                                                       |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| ZCHF supply on the sidechains         | Avalanche 16.67 ZCHF, Sonic 4.00 ZCHF (`totalSupply`).                                                                      |
| Sidechain pool                        | `BurnMintTokenPool 1.5.1`, registered as a minter (`isMinter(pool)` is true) on both chains.                                |
| Pool owner                            | `CCIPAdmin` (`0xdE4c...484E`), which is also set as `tokenPool` there.                                                      |
| Mainnet lane limits                   | Outbound to both chains: rate limiter disabled, i.e. **unlimited**. Inbound from them: enabled, capped at 100 ZCHF, refilling 5 ZCHF/h. |
| Sidechain lane limits                 | Outbound to mainnet: enabled, 100,000 ZCHF at 5,000 ZCHF/h. Inbound from mainnet: rate limiter disabled, i.e. **unlimited**. |
| Supported chains                      | Both selectors are still supported on the mainnet pool. The sidechain pools only support mainnet.                           |
| Mainnet pool                          | `BurnMintTokenPool 1.5.1` (not lock/release). Inbound from a sidechain mints on mainnet, bounded by the 100 ZCHF cap.       |
| Legacy minter proposal fee and period | 1000 ZCHF and 14 days on both chains.                                                                                       |
| FCS minter proposal fee and period    | 1200 ZCHF and 60 days on both chains.                                                                                       |

Pending on mainnet `CCIPAdmin` (`0x2527...Ef8`), proposed 2026-11-28 through `CCIPGovernance`:

- `removeChain` Avalanche: enactable from 2026-12-05 22:56 UTC.
- `removeChain` Sonic: enactable from 2026-12-05 22:57 UTC.

Until then both lanes work in the sidechain-to-mainnet direction (see below).

Not yet known:
- The `QUORUM` value. The `QUORUM()` call reverts on `BridgedGovernance`.

Rate limiter note: in a Chainlink `RateLimiter`, `isEnabled = false` means no limit applies.
Capacity 0 and rate 0 with `isEnabled = true` is rejected (`InvalidRateLimitRate`, checked with an
`eth_call` on the Avalanche pool). The smallest working limit is enabled with capacity 2 and rate 1
(wei), which blocks any real transfer.

## Sending between mainnet and the sidechains

Both directions work today:

- **Mainnet to a sidechain:** mainnet burns, the sidechain pool mints. Unlimited on both ends.
- **Sidechain to mainnet:** the sidechain pool burns, mainnet mints, bounded by the mainnet inbound
  cap (100 ZCHF, 5 ZCHF/h).

Until the mainnet removal is enacted (from 2026-12-05 22:56 UTC), the mainnet inbound cap is what
limits damage from a compromised sidechain.

After the mainnet removal is enacted, the sidechain pool still lists mainnet as a destination
and mainnet no longer accepts the chains. A transfer sent from a sidechain then burns there, and
the delivery on mainnet fails. The tokens are not minted on mainnet unless the lane is added back.
To avoid this:

- Set the sidechain outbound limiter to enabled with capacity 2 and rate 1 using `applyRateLimit`
  (immediate, any qualified voter). Setting it to 0 or disabled would make it unlimited.
- Or remove mainnet on the sidechain `CCIPAdmin` as well (7 day delay).

Whether to remove the lanes on the sidechain side, or leave the sidechains as islands, is up to the
association. It is not a safety issue: mainnet is the gate, and re-opening a lane needs a mainnet
proposal anyway.

Also consider limiting mainnet to sidechain (enabled, capacity 2, rate 1) now, since it is
unlimited until the removal is enacted.

## Risk model

Once the lanes are gone, a sidechain cannot affect the protocol. The remaining risks are:

1. **A lane is re-opened.** This needs `proposeAddChain` or `proposeRemotePoolUpdate` on the
   mainnet `CCIPAdmin`, or the same on the sidechain. It is the most important risk. The mainnet
   side is the real safeguard.
2. **An existing privileged role is abused.** The pool is a minter. If the pool is pointed to a
   malicious remote pool, or admin or owner moves (`AdminTransferred`), it could mint. This still
   needs a lane to be dangerous, otherwise the damage stays on the sidechain.
3. **A new minter on the sidechain.** Mainnet to sidechain is unlimited until the removal is
   enacted, so someone could bridge over the 1000 (legacy) or 1200 (FCS) ZCHF fee. The proposal
   then needs to survive the 14 day (legacy) or 60 day (FCS) veto period. A minter approved there
   would only inflate local supply, and after lane removal it cannot be bridged out.
4. **Sidechain governance with nobody watching.** Votes can still be synced, so governance stays
   usable. If nobody monitors, a proposal passes unchallenged after its delay.
5. **Fake or odd supply on explorers and aggregators.** A reputation problem, not a financial one.

## What to watch

A handful of events on a short list of addresses is enough. Transfers are not needed.

### On Avalanche (`6433500567565415381`) and Sonic (`1673871237479749969`)

The contract addresses are identical on both chains.

| Contract                              | Address         | Events                                                                                                                                                                                                                                                                     |
| ------------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CCIPAdmin`                           | `0xdE4c...484E` | `ProposalMade`, `ProposalDenied`, `ProposalEnacted`, `AddChainProposed`, `RemoveChainProposed`, `RemotePoolUpdateProposed`, `AdminTransferProposed`, `ChainAdded`, `ChainRemoved`, `RemotePoolAdded`, `RemotePoolRemoved`, `AdminTransferred`, `RateLimit`, `TokenPoolSet` |
| `BridgedFrankencoin`                  | `0xD4dD...5553` | `MinterApplied`, `MinterDenied`, `Transfer` from or to the zero address only (mint and burn above a tiny threshold)                                                                                                                                                        |
| `MinterGovernance` (FCS)              | `0x4655...e73c` | `MinterAnnounced`                                                                                                                                                                                                                                                          |
| `BridgedGovernance`                   | `0x4fF4...13ab` | `MessageReceived`. Any message means the lane is alive again                                                                                                                                                                                                               |
| `TokenAdminRegistry` (per-chain CCIP) | not in config   | `AdministratorTransferRequested`, `AdministratorTransferred`, `PoolSet`, filtered by the ZCHF token. The address needs to be taken from the Chainlink CCIP directory                                                                                                       |

The pool itself (`0x7CBa...7743`) only changes through `CCIPAdmin`, so its events are optional.
Adding `OwnershipTransferred` is a cheap safety net.

### On mainnet (already indexed, keep)

- `CCIPAdmin` (`0x2527...Ef8`): the same proposal and apply events, filtered to the two chain
  selectors above.
- Token pool (`0x9359...4B79`): chain config and remote pool changes for those selectors.
- `Frankencoin`: minter changes for the CCIP pool.

## Options

| Option                                                             | Cost                                                | Verdict       |
| ------------------------------------------------------------------ | --------------------------------------------------- | ------------- |
| Keep both chains in Ponder as they are                             | High: RPC calls and backfill on dead chains         | No            |
| Minimal Ponder config on those chains (few contracts, no Transfer) | Low, but 2 chains, RPC keys and restart risk remain | Not worth it  |
| **Remove from Ponder, use a standalone watcher**                   | Very low                                            | **Preferred** |

### Standalone watcher

- A cron job every 10 to 15 minutes calls `eth_getLogs` over the few addresses above (viem).
- It stores the last scanned block in a file.
- It alerts to a chat or email channel.
- It sends a heartbeat, so silence means the watcher works and not that it died.
- Alchemy address-activity webhooks are an alternative, but they add a vendor dependency.
- Why not Ponder for this: Ponder's realtime sync handles every block (headers and logs), at most
  50 blocks per poll. A longer `pollingInterval` does not skip blocks, it only builds a bigger
  backlog (see the Arbitrum, Base and Sonic comments in `ponder.config.ts`). Cost scales with block
  count, not with events. A watcher that calls `eth_getLogs` over a block range for a few addresses
  costs a few requests per run, whatever the block time.
- The Etherscan v2 API (`module=logs&action=getLogs`, one key for many chains) is a fine second
  source or cross-check. Check that it covers Avalanche (43114) and Sonic (146) and its rate limits
  before relying on it.
- Vetoing on a sidechain needs a vote sync from mainnet and gas on that chain. The alert should
  name the veto path (`denyMinter`, `CCIPAdmin.deny`) and the proposal deadline.

## Consequences of removing the chains from Ponder

- **History is lost.** A config change makes Ponder start a new build and reindex. Old rows for
  those chains do not carry over, so the API's cross-chain supply reconstruction
  (`ERC20TotalSupply`) would lose their history.
    - Fix: export the final `ERC20TotalSupply` and balance rows once and serve them as frozen
      constants.
- **Totals.** Anywhere the API sums supply across chains, the frozen values must stay in the sum.
  Otherwise total supply will look too low.
- **Explorer whitelisting** does not depend on our indexer and is unaffected.
- **Config cleanup.** Remove both chains and their contracts from `ponder.config.ts`, including
  the FCS governance contracts (`MinterGovernance`, `BridgedVotes`) that share a start block per
  chain. Then run `yarn codegen`.

## Open questions

1. Is the lane-removal proposal already made on mainnet, and when can it be enacted?
2. Does the association keep gas (AVAX and S) and a ready veto script for both chains?
3. Should the frozen history stay visible in the API, or can those chains be cut from charts?
4. Which alert channel should the watcher use?

## Next steps

1. Answer the open questions.
2. Look up the `TokenAdminRegistry` address on Avalanche and Sonic.
3. Export the final supply and balance snapshots for both chains.
4. Build the watcher and run it alongside Ponder for a while.
5. Remove Avalanche and Sonic from Ponder and the API.
