# Frankencoin Ponder Indexer

Blockchain indexer for the Frankencoin (ZCHF) ecosystem. Indexes Ethereum mainnet + 7 L2s and exposes data via GraphQL.

- Production: **ponder.frankencoin.com**
- Test: **ponder.test.frankencoin.com**

## Setup

```bash
cp .env.example .env.local
yarn install
yarn dev
```

**.env.local** — required fields:

```env
ALCHEMY_RPC_KEY=your_key_here

# Optional: Postgres (omit to use SQLite)
DATABASE_URL=postgres://...
```

## Commands

```bash
yarn dev          # development (live reload, no UI)
yarn dev:ui       # development with Ponder UI
yarn start        # production. Schema per Railway deployment (restarts resume); locally a new run_<unix time>
yarn codegen      # regenerate types after schema changes
yarn typecheck    # TypeScript check
```

## ERC20 allowances

`GET /allowances?owner=0x1111111111111111111111111111111111111111`

`GET /allowances?spender=0x1111111111111111111111111111111111111111&chainId=1&token=FPS`

Combine optional `owner`, `spender`, `chainId` and `token` filters. Addresses and token symbols are case-insensitive.
Omitting chain and token includes ZCHF on all indexed chains plus FPS and FCS on Ethereum mainnet.
Filtering for FPS or FCS on a sidechain returns an empty page. Unknown symbols return HTTP 400.
The response contains `items` ordered by owner, chain ID, spender and token address. Pass `nextOffset` as `offset` until
`nextOffset` is null. The default and maximum `limit` is 200.

Each item contains `chainId`, `token` (ZCHF, FPS or FCS), `tokenAddress`, `owner`, `spender`, `amount` (decimal string in token base units),
`updated` (Unix seconds as a string), and `txHash` from the latest indexed Approval. Zero amounts remain
visible after revocation or full spending. A zero alone does not prove a positive grant occurred.
Automatic protocol permissions can make the contract's `allowance(owner, spender)` differ from this explicit amount.

For individual changes, query GraphQL at `/`. Approval events include finite allowance spending as well as grants
and revocations. Use block number and log index to order changes within a chain.

```graphql
{
  frankencoinApprovals(where: { owner: "0x1111111111111111111111111111111111111111" }, orderBy: "created", orderDirection: "desc") {
    items { chainId token tokenAddress owner spender amount created blockNumber logIndex txHash }
    pageInfo { hasNextPage endCursor }
  }
}
```

## Docs

See [CLAUDE.md](./CLAUDE.md) for architecture and development guidance.  
See [INDEXER_SUMMARY.md](./INDEXER_SUMMARY.md) for full schema and table reference.
