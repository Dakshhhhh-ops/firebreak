# Market evidence and the Blend adapter

## What runs where

| Component | Inputs | Effect |
|---|---|---|
| [Capture](../packages/census/src/capture-risk.mjs) | Two public mainnet contract reads, one Coinbase trade and Stellar bids | Writes a local JSON snapshot |
| [Risk dashboard](../packages/web/src/pages/Risk.tsx) | Saved snapshot and adjustable limits | Read-only assessment in the browser |
| [Native adapter](../contracts/firebreak-native/src/lib.rs) | Two compatible on-chain feeds and a depth report for each token | Supplies or withholds a price during a Blend price read |
| [Guardian](../contracts/firebreak-guardian) | Policy engine and existing governance authorization | Restricts an eligible pool through a separate transaction |

The snapshot and dashboard use recorded market data. The adapter uses separate local test inputs. No unsigned browser input, HTTP response or dashboard setting has permission to change pool behavior. No new contract was deployed. Existing deployment scripts still build their original package list.

## Price and liquidity evidence

The [saved sample](../eval/risk-snapshot.json) is from 26 December 2026 at 20:40:25 UTC. Both simulated contract reads and the order book reported ledger 66205231. The capture uses the Fixed v2.1 example configuration to identify the XLM sources and USDC token. The exchange feed names XLM by symbol. The Stellar DEX feed uses its token contract. The third reading is Coinbase XLM/USD trade 171731727, a separately fetched observation. External exchanges may include Coinbase. Both on-chain feeds use Reflector, so common failures are possible.

| Input | Recorded value | Age when captured |
|---|---:|---:|
| Reflector external exchanges | 0.11569344552870 USD | 325 s |
| Reflector Stellar DEX | 0.11579549048599 USDC | 325 s |
| Coinbase trade | 0.115681 USD | 36 s, rounded to whole timestamps |

The client rejects missing quotes, duplicate contract IDs, a quote from the future, ages over 600 seconds, or a difference of more than 24 ledgers between a feed read and the book. The venue timestamp is a trade time. The ledger number identifies the read, not the underlying price publication. The snapshot can be presented later because age is always evaluated at capture.

**Price spread** is 10,000 × (highest price / lowest price − 1). For this capture it is approximately 9.90 basis points, counting 1 USDC as 1 US dollar. The dashboard compares the full value before rounding.

**Displayed bid depth** adds the USDC amounts of bids priced at least best bid × (1 − band / 10,000). Horizon bid amounts are already in the counter asset. The calculation uses rational price comparisons and integer units of 0.0000001 USDC. It checks the market, level ordering and amount format. The [depth function](../packages/web/src/lib/depth.ts) uses at most 100 levels. If all 100 qualify, the result is a lower bound. An insufficient lower bound produces “Depth uncertain”.

| Band below the best bid | Visible demand |
|---|---:|
| 0.10% | 5,792.85 USDC |
| 0.25% | 8,208.29 USDC |
| 0.50% | 64,412.53 USDC |
| 1.00% | 97,611.59 USDC |
| 2.00% | 99,228.18 USDC |
| 5.00% | 113,375.30 USDC |

Offers may be cancelled. This snapshot excludes AMM liquidity, fees, other venues and position-specific liquidation costs. The USDC amounts do not assume a guaranteed USD conversion. Pool deposits are a separate quantity.

### Refresh the sample deliberately

Use Node 22.18+ and install the census dependencies. The capture needs public internet access, no account and no signing key. From the repository root:

```sh
npm ci --prefix packages/census
node packages/census/src/capture-risk.mjs
npm run data --prefix packages/web
```

This replaces eval/risk-snapshot.json after validation. Review its diff and update the presentation numbers before committing a refreshed capture. Builds and automated tests use the committed snapshot without querying public markets. A failed refresh leaves the previous file in place.

Sources include [Stellar order books](https://developers.stellar.org/docs/data/apis/horizon/api-reference/aggregations/order-books), [Circle’s USDC address list](https://developers.circle.com/stablecoins/usdc-contract-addresses), the [Coinbase ticker endpoint](https://api.exchange.coinbase.com/products/XLM-USD/ticker) and the [configured feed IDs](../crates/watcher/policies/fixed-v2.1.json). The script verifies that the issuer maps to the census USDC contract on Stellar mainnet.

## Dashboard

Run `npm ci --prefix packages/web` then `npm run dev --prefix packages/web`. Open the Vite origin with `/#/risk`. No wallet is required. Change the spread and bid thresholds, select a depth bar, inspect the source IDs and download the underlying evidence. Reset restores the 50 bps, 50,000 USDC and 1% demonstration settings. The result describes two checks on this snapshot. It is neither a credit rating nor a recommendation to borrow.

## Price validation inside Blend

A new local pool selects the adapter as its oracle during construction. The unmodified [Blend v2 pool WASM](../vendor/README.md) requests a price during submit. In that invocation the adapter queries both feeds and checks depth. The transaction can refuse a loan without waiting for a watcher to publish a freeze. The pool stays in its previous status.

| Method | Contract |
|---|---|
| __constructor / settings | Immutable primary, reference and reporter addresses, maximum age, price gap and minimum depth. All addresses must be distinct. |
| report | Requires reporter authorization. Rejects future, stale, repeated and out-of-order observations. Keeps the latest per token in temporary storage. |
| assess | Returns a reason or a price normalized to 14 decimals with the oldest evidence timestamp. |
| lastprice | Returns a price for accepted Stellar tokens only. Missing evidence yields no price. A failed external invocation can abort the transaction. |
| decimals / base | 14 places, USD denomination. |

Both feeds must quote US dollars and name assets by Stellar token address. Neither Reflector feed in the snapshot does both: the exchange feed names XLM by symbol, and the Stellar DEX feed quotes in USDC. With either of them the adapter gives no price at all. The on-chain gap uses Firebreak core’s integer basis points relative to the reference, rounded down. The exact configured threshold is accepted. The third venue check belongs to the dashboard only.

The reporter is trusted to supply an honest USD-cent depth observation using an agreed venue set and band. There is no automatic USDC-to-USD conversion and no live reporter service. The tests provide controlled observations. Reporter authorization proves who supplied the value, not its truth. Missing, expired or too-small reports withhold pricing. Production adoption needs independent reporting, token mappings, market-specific limits, monitoring and an audit of price-dependent actions including withdrawals and liquidations.

### Reproduce the integration

Use the pinned Rust toolchain and Stellar CLI 30.0.1. The second build supplies the required feed fixture. PowerShell from the repository root:

```powershell
cargo test --locked -p firebreak-native
stellar contract build --locked --package firebreak-native
stellar contract build --locked --package thin-market-oracle
$env:FIREBREAK_WASM_DIR = (Resolve-Path target/wasm32v1-none/release).Path
try { cargo test --locked -p firebreak-native } finally { Remove-Item Env:FIREBREAK_WASM_DIR }
```

The first suite uses Rust contract implementations against Blend WASM. The second loads the compiled adapter and feed into Soroban's test environment. The harness uses test assets, mocked user authorization and a stand-in backstop. One test explicitly disables authorization mocks for the reporting check. These are local functional tests, with no network throughput or production cost guarantee.

The [six tests](../contracts/firebreak-native/src/test.rs) compare a control borrow against an adapter-protected borrow, check balances, repayment and later recovery, refuse insufficient or missing depth, reject stale data, check reporter authorization and replay, and exercise the exact deviation boundary. A separate XLM position can still borrow in the tested pool during a USTRY disagreement. See [the isolation experiment](OPERATIONS.md#governance-and-isolation-experiments). The example uses 600 seconds, 500 bps and 100,000 USD cents. These settings are independent of the dashboard controls.

### Scope and rollout

Existing pools cannot switch their oracle through a normal admin call. See [Blend pool management](https://docs.blend.capital/pool-creators/pool-management). The original guardian still faces transaction ordering risk. The adapter addresses that ordering dependency only for paths that actually consult it. A wrong but mutually consistent pair of prices, a bad reporter or a failure to obtain a required quote can still cause loss or disruption. While it gives no price, nobody can start a liquidation, and a borrower can't take collateral out before repaying in full. The repayment assertion covers one path and should never be generalized to every exit.

Before production, test all price-consuming entry points, governance recovery, prolonged outages, transaction resource limits and independent feed provenance. No owner adoption, production safety or on-chain liquidity verification is claimed.
