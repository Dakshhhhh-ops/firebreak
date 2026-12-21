# Evaluation

The question: was the rule built to fit the attack it is shown on? Partly. The median rule was designed after the February incident was public, so the incident is **not** unseen data. What can be tested is whether the numbers, chosen only on earlier rounds, behave on the ten months that followed.

| File | What it is |
|---|---|
| `thresholds.json` | The frozen numbers, the rule that picked them and the known bias. Committed in f97b9de before anything below was run, unchanged since. |
| `results.json` | Every freeze with its price, every asset, the attack matrix. |
| `replay-yieldblox.json` | The incident on Blend's own WASM, for each response time. |
| `live-shadow.jsonl` | The bot's live log. |

```sh
cargo run --release -p firebreak-backfill --bin calibrate    # thresholds.json
cargo run --release -p firebreak-backfill --bin evaluate     # results.json, 7 s
cargo run --release -p firebreak-replay-lab                  # replay-yieldblox.json, about 70 s
```

All three run offline. Every decision comes from `firebreak_core::decide` and `recovered`, the functions the contract calls.

## Data

Every round of Reflector's Stellar-DEX feed that Horizon still holds, for every asset, taken from the feed's own `set_price` transactions.

| | Rounds | From | To | Missing |
|---|---|---|---|---|
| Calibration | 29,022 | 12 Nov 2025 | 20 Feb 2026 | 14 gaps, longest 90 min |
| Holdout | 87,339 | 21 Feb 2026 | 21 Dec 2026 | 93 gaps, none over 30 min |

- The feed repeats the last price when nothing trades, so neighbouring rounds are not independent samples.
- Many thin assets have long stretches with no price. The feed dropped 19 assets on 7 Sep. Those stretches show as "blind" below.
- Reflector's other feeds were not fetched. No reference price was available, so `require_ref` is not evaluated.

## Holdout

| | Assets | Asset-months | Freezes | Without USTRY on 22 Feb | Per asset-month | Price came back within a day |
|---|---|---|---|---|---|---|
| YieldBlox reserves | 6 | 60 | 9 | 8 | 0.13 | 8 |
| Everything else | 38 | 233 | 201 | 201 | 0.86 | 111 |

The nine freezes on the YieldBlox reserves, checked one by one:

| When (UTC) | Asset | Price | Median | Verdict |
|---|---|---|---|---|
| 22 Feb 00:15 | USTRY | 106.74 | 1.0574 | The known incident |
| 22 Feb 01:40 | USDGLO | 0.8907 | 0.9950 | Bad print. One round on a dollar token, the same night as the attack |
| 22 Feb 03:15 | EURC | 1.3142 | 1.1719 | Bad print. One round, the same night |
| 19 May 07:30 | AQUA | 0.02956 | 0.000315 | **Bad print, 94 times too high.** See below |
| 28 May 13:30 | XLM | 0.1965 | 0.1827 | False alarm. XLM really moved: 0.195 to 0.199 on Binance |
| 29 May 19:50 | XLM | 0.2349 | 0.2184 | False alarm. 0.234 to 0.237 on Binance. It did not recover for 27 hours |
| 28 Sep 12:50 | XLM | 0.2295 | 0.2130 | False alarm. 0.227 to 0.230 on Binance |
| 4 Dec 23:10 | XLM | 0.1007 | 0.1098 | False alarm. 0.097 to 0.100 on Binance |
| 4 Dec 23:10 | AQUA | 0.000170 | 0.000184 | False alarm. It fell with XLM in the same round |

So: 1 known incident, 3 other bad prints, 5 false alarms. New borrowing would have been off for 33 asset-hours in ten months, 27 of them from one XLM freeze. The Binance figures are XLMUSDT 5-minute closes around the round, from `data-api.binance.vision`.

The freezes on other assets were not checked by hand. 86 of 201 stood against a price that did not come back within a day.

### A second real case

On 19 May 2026 Reflector published AQUA at 0.0295573 instead of 0.000315 (ledger 62636193, transaction `5abb04bc25971d42efe03fddfb260b5f37e98027daffcab7a70c3196740e0f80`). The round before and the round after were normal. AQUA traded around 0.000316 on Stellar's exchange at that moment. The frozen rule trips on that round.

What this does not show: we found no cause, no attacker and no loss. AQUA's collateral factor in the YieldBlox pool was 0, so the price could not be borrowed against there. YieldBlox's adapter has no deviation check on AQUA and would have passed it on.

## Which assets the rule fits

This is a finding, not a footnote: on thin assets the rule with these numbers is not usable. 26 of 44 assets fail, 7 are borderline and 11 pass.

- **fit**: at most one freeze a quarter, and all of them cleared on their own within a day.
- **needs a reference**: up to three a quarter, or one that needed the DAO. Consider `require_ref`. We have not measured how much it helps.
- **not fit**: more than that, or the rule could not judge more than 5% of the rounds because the feed had no recent price.

This table was made after seeing the holdout and describes it. It does not predict the future. `*` = YieldBlox reserve.

| Asset | Verdict | Freezes | Per quarter | Cleared within a day | % of time frozen | % of rounds blind |
|---|---|---|---|---|---|---|
| AQUA * | fit | 2 | 0.6 | 2 | 0.0 | 0.0 |
| CETES * | fit | 0 | 0.0 | 0 | 0.0 | 0.0 |
| EURC:GDHU * | fit | 1 | 0.3 | 1 | 0.0 | 0.0 |
| USDGLO * | fit | 1 | 0.3 | 1 | 0.0 | 0.0 |
| USTRY * | fit | 1 | 0.3 | 1 | 0.0 | 0.0 |
| PYUSD | fit | 0 | 0.0 | 0 | 0.0 | 0.0 |
| Solv BTC | fit | 1 | 0.8 | 1 | 0.0 | 0.0 |
| TESOURO | fit | 1 | 0.3 | 1 | 0.3 | 0.0 |
| XRP | fit | 3 | 0.9 | 3 | 0.0 | 2.3 |
| ZUSD | fit | 0 | 0.0 | 0 | 0.0 | 0.0 |
| yUSDC | fit | 0 | 0.0 | 0 | 0.0 | 0.0 |
| XLM * | needs a reference | 4 | 1.2 | 3 | 0.4 | 0.0 |
| ARSX | needs a reference | 2 | 1.5 | 1 | 1.0 | 0.0 |
| CALZDNKG… | needs a reference | 3 | 2.2 | 0 | 13.2 | 0.0 |
| CDN7CMIQ… | needs a reference | 4 | 3.0 | 1 | 13.9 | 0.0 |
| RWF | needs a reference | 2 | 1.5 | 1 | 1.9 | 0.0 |
| USDT0 | needs a reference | 2 | 1.9 | 2 | 0.0 | 0.0 |
| XRF | needs a reference | 5 | 1.5 | 2 | 5.5 | 0.0 |
| ARS | not fit | 2 | 0.7 | 1 | 0.7 | 20.9 |
| ARST | not fit | 8 | 3.0 | 3 | 12.1 | 22.0 |
| AUDD | not fit | 0 | 0.0 | 0 | 0.0 | 17.4 |
| BRLT | not fit | 0 | 0.0 | 0 | 0.0 | 35.8 |
| BTCLN | not fit | 1 | 0.4 | 1 | 0.0 | 21.5 |
| CBBEPK2E… | not fit | 1 | 0.7 | 0 | 5.3 | 35.8 |
| CLPX | not fit | 19 | 7.3 | 8 | 25.2 | 23.3 |
| EURC:GAQR | not fit | 12 | 3.6 | 10 | 5.5 | 0.0 |
| FIDR | not fit | 14 | 8.9 | 7 | 20.3 | 31.9 |
| GYEN | not fit | 8 | 3.0 | 2 | 17.7 | 22.2 |
| IDRT | not fit | 0 | 0.0 | 0 | 0.0 | 21.3 |
| KALE | not fit | 12 | 4.6 | 4 | 18.4 | 23.4 |
| KES | not fit | 4 | 2.8 | 0 | 21.5 | 35.8 |
| PEN | not fit | 12 | 8.5 | 5 | 32.5 | 35.8 |
| SSLX | not fit | 48 | 14.5 | 40 | 17.7 | 0.0 |
| TZS | not fit | 4 | 2.7 | 2 | 11.9 | 35.0 |
| XCHF | not fit | 3 | 1.2 | 3 | 0.1 | 23.4 |
| abUSDC | not fit | 0 | 0.0 | 0 | 0.0 | 35.8 |
| acCELO | not fit | 8 | 5.7 | 6 | 11.3 | 35.8 |
| aeETH | not fit | 6 | 4.2 | 1 | 17.9 | 35.8 |
| aeUSDC | not fit | 1 | 0.7 | 1 | 0.0 | 35.6 |
| apMATIC | not fit | 5 | 3.5 | 3 | 8.2 | 35.8 |
| apUSDC | not fit | 0 | 0.0 | 0 | 0.0 | 35.8 |
| apUSDT | not fit | 2 | 1.4 | 0 | 12.6 | 35.8 |
| asSOL | not fit | 7 | 4.8 | 1 | 29.4 | 35.6 |
| asUSDC | not fit | 1 | 0.6 | 1 | 0.0 | 33.1 |

## Compared with Blend's previous-round rule

Blend's adapter compares a price with the one round before it and refuses a jump above a limit, 10% for USTRY, CETES and EURC at YieldBlox. We ran that 10% rule on the same rounds. The port is checked against the adapter WASM YieldBlox runs. That WASM behaves differently from the published source after a silence, so we followed the WASM.

On the YieldBlox reserves:

- **Blend's rule refused the first round of all four bad prints too**, and it stayed quiet on all five false alarms. On single-round errors it does as well as Firebreak and interrupts less.
- It fails when the bad price is published twice. That happened once in ten months, on 22 Feb, and it cost $10.87M.
- YieldBlox had the check switched off for XLM and AQUA.

The two are complementary. The adapter refuses a single jump by itself. Firebreak needs someone to trigger it, but it still knows the price is wrong at the second print.

## Generated attacks

12 shapes, 3 sizes, 40 starting points on each of the six reserves. None was used to choose the numbers. A price is harmful once it is 17% off: 1 / (0.90 x 0.95), where borrowing and walking away starts to pay. Each cell is **Firebreak / Blend's rule**: how often the rule tripped no later than the first harmful round, and how often Blend's rule let no harmful price through.

| Shape | up to 1.25x | up to 2x | up to 100x |
|---|---|---|---|
| single spike | 100% / 100% | 100% / 100% | 100% / 100% |
| double print | 100% / 0% | 100% / 0% | 100% / 0% |
| long poison, 4 h | 100% / 0% | 100% / 0% | 100% / 0% |
| oscillation, every other round | 100% / 100% | 100% / 100% | 100% / 100% |
| ramp over 30 min | 100% / 0% | 100% / 0% | 100% / 0% |
| ramp over 4 h | 2% / 0% | 100% / 0% | 100% / 0% |
| ramp over 24 h | 0% / 0% | 1% / 0% | 100% / 0% |
| staircase, 5% every 15 min | 100% / 0% | 100% / 0% | 100% / 0% |
| staircase, 7% every 55 min | 20% / 0% | 20% / 0% | 20% / 0% |
| silent 20 min, then jump | 100% / 0% | 100% / 0% | 100% / 0% |
| silent 100 min, then jump | 0% / 0% | 0% / 0% | 0% / 0% |
| low spike, two rounds | 100% / 0% | 100% / 0% | 100% / 0% |

The misses:

- **Slow moves.** Drifting up over 24 hours to 1.25x or 2x is missed almost every time. So is 1.25x over 4 hours.
- **An attacker who knows the rule.** Steps of 7% every 55 minutes stay under the 7.5% limit and are caught on time in only about a fifth of the runs, whatever the size.
- **Silence, then a jump.** If the feed is silent for 100 minutes the median has no history and the rule can't judge. Missed every time. A gap close to this happened on 20 Feb 2026 (90 min).

"On time" means the evidence is there. In most shapes the trip comes in the same round as the harmful price, so whoever triggers races the attacker. When Blend's adapter also refuses the first jump, there is one round, about 5 minutes, to act.

## Replay of 22 Feb 2026

Two identical pools, one with Firebreak. Seconds are the response time of whoever calls `trigger`.

| After the first bad round (00:15:22) | After the accepted round (00:20:27) | Blocked |
|---|---|---|
| 0 to 327 s | 0 to 22 s | All three borrows, $10.87M |
| 328 to 406 s | 23 to 101 s | Borrows 2 and 3, $10.86M |
| 407 to 544 s | 102 to 239 s | Borrow 3, $9.86M |
| 545 s and later | 240 s and later | Nothing |

From 602 s after the first bad round the feed is normal again and `trigger` is refused. In the run with an immediate trigger, the pool reopens on evidence at 00:51:11.

- **Real:** Blend's pool WASM and YieldBlox's adapter WASM as deployed; every USTRY and XLM round; the attacker's 12 pool requests since 20 Feb 17:02 with their amounts, ledgers and order; the adapter's settings; the XLM and USDC reserve settings.
- **Reconstructed:** pool liquidity (one lender, 100M XLM and 2M USDC); the USTRY collateral factor of 0.90, since it was changed after the incident and the attacker's own 20 Feb borrow needed at least 0.88; other USTRY settings, which are today's; the backstop; the feed contract that stores the recorded prices.
- **Assumed:** the attacker keeps the same timing, order and amounts. A trigger in the same second as a borrow counts as too late. The trigger transaction succeeds at the chosen second.

This is not a replay of the full historical ledger state. We found no free source for it that was practical to download.

### Format of `replay-yieldblox.json`

- `starts.<name>`: `ts`, `ledger`, `seconds_to_each_borrow`
- `without_firebreak`, `with_firebreak_at_0_s`: steps with `ts`, `ledger`, `kind` (`round`, `supply_collateral`, `borrow`, `trigger`), `ok`, `pool_status` after the step, `detail`. In a `round`, `ustry_pool: null` means the adapter refused the price.
- `response_times`: one entry per `start` and `delay_s` (every 10 s to 600, plus the exact edges) with `froze`, `borrows_blocked` for the three borrows, `blocked_usd`. Between two entries, use the one below.
