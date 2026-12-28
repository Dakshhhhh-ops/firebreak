# Test the pool you plan

**Before you open a lending pool on Blend v2 or BLNT V3: this opens a copy of it on Stellar's test network and shows what it lends when its price stops, gets old, falls or lies.**

[A quick, simulated version](https://firebreak-stellar.vercel.app/#/plan) runs in your browser, and gives you the settings file for this one.

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak && npm ci --prefix packages/sdk
node scripts/pool-test.ts examples/pool-test/one-source.json
```

- **You need** Git and Node 22.18 or newer. No wallet, no money, no signature, no account with us.
- **It takes** 8 to 11 minutes for 176 to 180 transactions, and costs nothing. The network's test money pays the fees.
- **You get** a report for your records: the hash of your settings file, what each loan got, a link to each transaction, and what stays open.
- **You don't need our lock.** Firebreak is a lock that checks the price before a Blend pool lends. The test opens your pool twice, without it and with it. The first column is your pool alone, and the report says where that was enough.

## What it found in two invented pools

**With three price sources the pool alone was enough in 5 of 7 cases, with one source in 2 of 7.** A better price source did most of the work. In pool B's other two cases every source was false: the lock refused the loan in one, and made it smaller in the other.

Real transactions with test money, each linked in the two reports below. How much was lent for each $100 of collateral, at a price that was wrong:

| What happened to the price | Pool A alone, one price source | Pool B alone, a feed of three sources | Both with the lock |
|---|---|---|---|
| None at all | Refused | Refused | Refused |
| Stopped, while the real one fell by half | **$166** | Refused | Refused |
| Fell slowly by 20%, for real | Refused | Refused | Refused |
| One source says 100 times the price, for one round or for 95 minutes | **$8,294** | Refused | Refused |
| Every source says it, for one round | **$8,294** | **$6,451** | Refused |
| Every source says it for 95 minutes | **$8,294** | **$6,451** | **A: $8,294. B: $2,496**, all that its hourly ceiling had left |

- **The lock has a price.** While one source was old or false it also refused honest loans that the pools alone paid.
- **The lock has a limit.** If every price source lies, it held in our test, with a complete price history, until every price had been false for 95 minutes. It can give way sooner when a price has been missing for long, or right after a real, hard price move. Then only its limit per hour is left. In pool A that limit was higher than the loan, so it changed nothing.

Full reports: [pool A](../examples/pool-test/one-source.report.md), on Blend v2, and [pool B](../examples/pool-test/majority.report.md), on our own copy of BLNT V3's code. Neither is a real team's pool, and no team has agreed to anything.

## Now with your numbers

Copy one of the two sample files, put your settings in, and run the same command with its name. `--check` at the end only reads the file and names each mistake with its line. After Ctrl+C or a network failure, the same command goes on where it was.

The file is the one for [opening a pool](NEW-POOL.md#what-to-prepare), with one part more:

| `test` | |
|---|---|
| `code` | `"blend-v2"` or `"blnt-v3"` |
| `collateral`, `loan` | The two assets to try |
| `prices`, `deposits` | Dollars for one token, and what lenders put in, in tokens |
| `feed` | `"one source"`, with `max_age` in seconds and `max_jump_percent`, or `"majority of three"`, with `max_age` and `max_gap_percent` |

## What it can't tell you

- It tries new loans in one pair of assets, at a price of the collateral that is too high. The lock does nothing for liquidations.
- The money, the prices and the people are ours. It can't know how likely your real sources are to fail.
- It doesn't write your monitoring or your plan for an incident.
- It takes no address of an open pool, and it never touches the main network.
- The majority feed is [our own test version](../contracts/fixtures/guarded-feed/src/lib.rs). Nobody outside has audited it or the lock, and no pool uses the lock.

## Why these four cases

BLNT's public guide tells whoever opens a pool on its code to "[test outage, stale-price, depeg, and manipulated-market scenarios](https://github.com/BLNT-Protocol/blnt-contracts-v3/blob/e4d32d2b3b4aaaf8012198c0e606707742228c0a/docs/POOL_DEPLOYMENT.md#3-pool-oracle)" before enabling borrowing. Its repository has [an outage test](https://github.com/BLNT-Protocol/blnt-contracts-v3/blob/e4d32d2b3b4aaaf8012198c0e606707742228c0a/test-suites/mainnet/EXAMPLE.md) for one of its own pools. We found no command there that takes the settings of a pool you plan, so we wrote one. BLNT didn't ask for it and has no part in it.
