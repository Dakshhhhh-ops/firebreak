# Example: Firebreak policies for Etherfuse's Blend pool

**Example, not endorsed by Etherfuse.** We have not spoken with them about it.

**Made after seeing the holdout, so it is not blind.** The numbers are the frozen ones from `thresholds.json`, unchanged.

**The result is weak evidence.** On the prices this pool really reads, there was no bad print in ten months for Firebreak to catch. It froze once, a false alarm on TESOURO, and it did not react to a TESOURO price that was late for 100 minutes. The large bad prints of that time, USTRY on 22 February included, were on a feed this pool does not read.

```sh
cargo run --locked --release -p firebreak-backfill --bin etherfuse_example > eval/etherfuse-example.json
```

Every replay number below is in that file. The command runs offline.

## The pool

Pool `CDMAVJPFXPADND3YRL4BSM3AKZWCTFMX27GLLXCML3PD62HEQS5FPVAI`, read from mainnet at ledger 66130272 (22 Dec 2026, 12:32 UTC) with simulated calls.

It is frozen: status 4, set by its admin on 28 Aug 2026 (transaction `ce45974c103982c8f2dd868c99f8409b66bd0ea9b234ff072f6fcc937750612c`). Under Blend's rules the admin could set it to on-ice that day but not to Active (`packages/census/snapshots/census-2026-12-22.json`). **This example is about what the emergency stop would do once borrowing is on again. It does not say the pool can reopen now.**

The pool's oracle `CAVRP26CWW6IUEXBRA3Q2T2SHBUVBC2DF43M4E23LEZGW5ZEIB62HALS` is an adapter. Behind it are two feeds, both with 14 decimals and a round every 5 minutes. All five tokens have 7 decimals.

| Reserve | Token | Feed the pool reads |
|---|---|---|
| XLM | `CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA` | Reflector external (exchange prices), `CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN` |
| USDC | `CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75` | Reflector external |
| CETES | `CAL6ER2TI6CTRAY6BFXWNWA7WTYXUXTQCHUBCIBU5O6KM3HJFG6Z6VXV` | The issuer feed, `CBWUSO5XZICR4FPKAQ4YDIYNZ2T26QMKUHWOSMPMWTXHFP3SJTAXGNCK` |
| USTRY | `CBLV4ATSIWU67CFSQU2NVRKINQIKUZ2ODSZBUJTJ43VJVRSBTZYOPNUR` | The issuer feed |
| TESOURO | `CD6M4R2322BYCY2LNWM74PEBQAQ63SA3DUJLI3L4225U4ZVCLMSCBCIS` | The issuer feed |

"Issuer feed" is our name for it. Its only writer is `GDH3FRHOOWXYXEASH43N2VOVFOPJSVJF3EQFSLBLJYFPHOUAF4N4AETH`, which is also the pool's admin. Its prices do not follow trades: they climb slowly, and CETES and TESOURO are multiplied by Reflector's peso and real rates. YieldBlox's pool read USTRY from Reflector's Stellar-DEX feed instead, and that is where the 106.74 print was.

## The policies

| | All five | XLM only |
|---|---|---|
| Trip distance and recovery band | 750 bps | |
| Prior rounds, minimum | 19, 9 | |
| Oldest round accepted | 600 s | |
| Normal rounds to recover, minimum hold | 6, 360 ledgers | |
| Level | 2, on-ice | |
| Reference | none | Reflector's Stellar-DEX feed, **required** |
| Reference limit | not used | 690 bps |

The full field values are under `policies` in the JSON.

- **XLM: the reference is the Stellar-DEX feed, not the external one.** The second experiment in `README.md` had them the other way round. This pool already reads XLM from the external feed, and the contract refuses a feed as its own reference. The same operators run both Reflector feeds, so they are independent in their price sources and not in who signs.
- **USTRY: none.** RedStone's USTRY price can be 12 hours old. If a fresh one were required, an old one would switch the policy off, and on 22 February it was 15 hours old.
- **CETES: none.** Same reason, and we have no recorded RedStone prices to test with.
- **TESOURO: none.** We found no reference besides the Stellar-DEX feed, which was itself wrong for days in February (below).
- **USDC: none.** The Stellar-DEX feed is quoted in USDC, so it can't say anything about USDC. RedStone was not checked for it here. We did that later, [for other pools](second-sources/README.md).

## Results on the feeds this pool reads

Holdout, 21 Feb to 21 Dec 2026, about 87,000 rounds per reserve:

| Reserve | Freezes | Bad prints caught | False alarms | Need the DAO | Hours frozen | Largest distance from the median |
|---|---|---|---|---|---|---|
| XLM | 0 | none occurred | 0 | 0 | 0 | 990 bps |
| USDC | 0 | none found | 0 | 0 | 0 | 11 bps |
| CETES | 0 | none occurred | 0 | 0 | 0 | 91 bps |
| USTRY | 0 | none occurred | 0 | 0 | 0 | 1 bps |
| TESOURO | 1 | none occurred | **1** | 0 | 7.33 | 974 bps |

Before the holdout there was no freeze either: 24 Nov 2025 to 20 Feb 2026 for CETES, USTRY and TESOURO, and only the last day of it for XLM and USDC.

**The TESOURO false alarm, 26 October 2026.**

- At 13:30 UTC the Stellar-DEX price fell from 0.255 to 0.228. The pool's feed stayed at 0.255 for 20 more rounds, up to 12.2% too high, and then followed.
- **Firebreak missed the late price.** A price that stands still fits its own median. It is a miss for a pool that lends against TESOURO, though a small one: with this pool's factors (0.80 for TESOURO, 0.95 for USDC), borrowing and walking away pays from about 32% too high.
- **Then it froze at 15:20, when the price became right again** (0.230 against a median of 0.255). It would have reopened by itself after 7.33 hours.
- The pool was already frozen by its admin that day, so nothing would have changed in practice.

**XLM with and without the reference.** Without it, the same policy freezes four times, all false alarms, 29.08 hours in total. With the reference required: none. No bad XLM print occurred, so this can't show what requiring it costs. The reference was missing in 0.04% of rounds.

| Without the reference (UTC) | Price | Median | Stellar-DEX feed |
|---|---|---|---|
| 29 May 19:45 | 0.2353 | 0.2186 | 0.2286 |
| 22 Aug 05:15 | 0.1976 | 0.2155 | 0.2084 |
| 28 Sep 12:50 | 0.2299 | 0.2131 | 0.2295 |
| 4 Dec 23:10 | 0.1002 | 0.1099 | 0.1007 |

XLM moved the same way on Binance each time (XLMUSDT 5-minute closes, `data-api.binance.vision`).

## What if the pool read the Stellar-DEX feed?

It does not. This is the feed the rest of `eval/` uses, and it shows what the same numbers do where bad prints do happen. The hand check compared each price with the pool's own feed.

| Reserve | Period | Freezes | Bad prints caught | False alarms | Need the DAO | Hours frozen |
|---|---|---|---|---|---|---|
| XLM, reference required | holdout | 0 | none occurred | 0 | 0 | 0 |
| CETES | calibration | 3 | 3 | 0 | 0 | 2.09 |
| CETES | holdout | 0 | none occurred | 0 | 0 | 0 |
| USTRY | calibration | 0 | none occurred | 0 | 0 | 0 |
| USTRY | holdout | 1 | **1, the 22 February print** | 0 | 0 | 0.6 |
| TESOURO | calibration | 2 | 1 | **1** | **1** | 242.25 |
| TESOURO | holdout | 1 | 0 | **1** | 0 | 23.42 |

- USDC has no price on this feed.
- The one that needs the DAO is `not_recovered_after_7_days` in the file. No freeze anywhere in this run was `dao_only`, the kind that can never close on evidence.
- XLM had no reference for 98.95% of the calibration rounds, because the external feed is only recorded from 19 February. Its zero freezes there mean nothing, so the row is left out.
- **TESOURO is the bad case.** From 29 January the DEX price sat about 8% too low for 682 rounds, and Firebreak did not trip. When it went back up on 1 February, it tripped, and the price did not return to the wrong level it was measured from. It would have stayed frozen until the DAO acted. The run assumes about 7 days for that.
- On 12 February the DEX price of TESOURO dropped to 0.121 against 0.225 on the issuer feed and stayed there for 574 rounds. Firebreak tripped on the first one.
- Requiring a reference on USTRY would not have been needed to catch 22 February, and with a stale one it would have been missed. See `README.md`.

## What this does not show

- **It does not show that this pool needed Firebreak.** Its feeds had no sudden wrong price in this data.
- The risk that is left for CETES, USTRY and TESOURO is the one account that writes their feed: a lost key or a wrong value. That did not happen, so the replay says nothing about it. The feed contract has a setting named `max_yield_deviation`, value 5, and the adapter has a limit per asset, 5 for these three. We tested neither.
- XLM and USDC before 19 February 2026 are not covered. CETES, USTRY and TESOURO start on 24 November 2025, when the issuer feed did.
- Whether a freeze was a false alarm is a hand judgement. The bad ones are listed in the source, all others count as false alarms.
- These policies were never put on-chain. A test checks the frozen numbers, that only XLM has a reference, and the contract's limit for it. It does not run the contract.
- As everywhere in Firebreak, a borrow that lands before the trigger is not stopped.

## Data

| File in `crates/backfill/data` | Rounds | What |
|---|---|---|
| `etherfuse-issuer-feed.csv.gz` | 112,973 | USTRY, CETES, TESOURO, from the feed's own `set_price` transactions on Horizon |
| `etherfuse-reflector-external.csv.gz` | 87,307 | XLM, USDC, the same way. XLM is identical to `reference-cex.csv.gz` in all 87,057 shared rounds |

The transactions carry CETES in pesos and TESOURO in reais. The contract stores them multiplied by the newest rate Reflector's currency feed had on-chain in an earlier ledger, so `fetch/pack_feed.py` does the same. We compared 60 rounds of each of the three assets, from 21 and 22 December, with what the contract still stored: all 180 were equal to the last digit. Older rounds are no longer on-chain and rest on that rule.

To fetch again, from `crates/backfill/fetch` (needs `stellar-sdk` for Python; Horizon drops rounds older than about a year):

```sh
python fetch_reflector.py raw-issuer 59700000 66130000 GDH3FRHOOWXYXEASH43N2VOVFOPJSVJF3EQFSLBLJYFPHOUAF4N4AETH CBWUSO5XZICR4FPKAQ4YDIYNZ2T26QMKUHWOSMPMWTXHFP3SJTAXGNCK
python fetch_reflector.py raw-fx 60000000 66130000 GCSJ7NZKNRP2NXUOOPHGNNPGOEMUKGUNPLQ4NOW2B2L4X7WEO6NQFXRF CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC
python fetch_reflector.py raw-external 61308241 66130000 GCJ2RDQLOVNOYBD2LELEGEVIDZ3LRLPHGANVOFJZXTUQHKHVZX2LMRFB CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN
python pack_feed.py raw-issuer ../data/etherfuse-issuer-feed.csv.gz 0,1:6,2:3 raw-fx
python pack_feed.py raw-external ../data/etherfuse-reflector-external.csv.gz 13,5
```
