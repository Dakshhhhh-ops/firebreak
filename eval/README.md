# Evaluation

The question: was the rule built to fit the attack it is shown on? Partly. The median rule was designed after the February incident was public, so the incident is **not** unseen data. What can be tested is whether the numbers, chosen only on earlier rounds, behave on the ten months that followed.

[The long version of this page](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/README.md) has every table in full, as of 28 December 2026.

| File | What it is |
|---|---|
| `thresholds.json` | The frozen numbers, the rule that picked them and the known bias. Committed in f97b9de before anything below was run, unchanged since. |
| `results.json` | Every freeze with its price, every asset, the attack matrix. |
| `results-with-reference.json` | A second experiment, made after seeing the holdout. See the last section. |
| `replay-yieldblox.json` | The incident on Blend's own WASM, for each response time. |
| `live-shadow.jsonl` | The bot's live log. |
| `real-loans/` | Every loan three mainnet pools gave from 17 to 27 December 2026, judged by the rule, and a test of a limit per hour. |
| `mainnet-copy/` | Real mainnet requests replayed without the lock, in the test ledger that the copy of mainnet runs in, against mainnet's own results. |
| `attacks-elsewhere/` | How often a wrong price cost a lending protocol money since 2020, and what the rule says to the 20 largest cases. |
| `lenders/` | How many of the lenders who were paid back in February 2026 lend on Blend-type pools again. |
| `worst-price/` | What it costs and stops if a loan must also be covered at the worst prices of the last 95 minutes: the same real loans, and 16 of the attacks elsewhere. |
| `browser-tests/` | The page "Run our tests" against Stellar's own host: the same transactions, every answer and everything stored compared. |
| `big-tests/` | [What a price feed hands out](big-tests/GAPS.md) when prices were missing, and how long a lie then has to last. Also the rules of larger counts, written before their first result. |
| `settings/` | The same rule with 98 settings on data we already knew. Many do better there than ours. No new evidence that the rule works. |

```sh
cargo run --release -p firebreak-backfill --bin calibrate    # thresholds.json
cargo run --release -p firebreak-backfill --bin evaluate     # results.json, 7 s
cargo run --release -p firebreak-backfill --bin evaluate_reference   # results-with-reference.json
cargo run --release -p firebreak-replay-lab                  # replay-yieldblox.json, about 70 s
```

All four run offline. Every decision comes from `firebreak_core::decide` and `recovered`, the functions the contract calls.

The programs in the folders above start with a few lines that say what each one counts, how to run it, and whether it reads a public server. Their tests and checks, from the root of the repo:

```sh
make test-js                                   # every eval/*/*.test.ts, with the packages' own tests
node eval/big-tests/count.ts --check           # the big tests' numbers against their saved lines
packages/sdk/node_modules/.bin/tsc -p eval     # types, after npm ci in packages/sdk and packages/census
```

## Data

Every round of Reflector's Stellar-DEX feed that Horizon still holds, for every asset, taken from the feed's own `set_price` transactions.

| | Rounds | From | To | Missing |
|---|---|---|---|---|
| Calibration | 29,022 | 12 Nov 2025 | 20 Feb 2026 | 14 gaps, longest 90 min |
| Holdout | 87,339 | 21 Feb 2026 | 21 Dec 2026 | 93 gaps, none over 30 min |

- Until late February 2026 the feed repeated the last price when nothing traded: 73% to 78% of all prices were the same as in the round before, 2% or less since May (`node scripts/feed-repeats.ts`). So neighbouring rounds are not independent samples, above all in the calibration data.
- Many thin assets have long stretches with no price. The feed dropped 19 assets on 7 Sep. Those stretches count as "blind" below.
- This first run used no reference price. The second experiment at the end adds one.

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

On 19 May 2026 Reflector published AQUA at 0.0295573 instead of 0.000315 (ledger 62636193, transaction `5abb04bc25971d42efe03fddfb260b5f37e98027daffcab7a70c3196740e0f80`). The rounds before and after were normal, and the frozen rule trips on that round. We found no cause, no attacker and no loss: AQUA's collateral factor in the YieldBlox pool was 0. YieldBlox's adapter has no deviation check on AQUA and would have passed the price on.

## Which assets the rule fits

This is a finding, not a footnote: on thin assets the rule with these numbers is not usable. 26 of 44 assets fail, 7 are borderline and 11 pass.

| Verdict | Assets (`*` = YieldBlox reserve) |
|---|---|
| **Fit** (11): at most one freeze a quarter, all cleared on their own within a day | AQUA\*, CETES\*, EURC:GDHU\*, USDGLO\*, USTRY\*, PYUSD, Solv BTC, TESOURO, XRP, ZUSD, yUSDC |
| **Needs a reference** (7): up to three a quarter, or one that needed the DAO | XLM\*, ARSX, CALZDNKG…, CDN7CMIQ…, RWF, USDT0, XRF |
| **Not fit** (26): more than that, or more than 5% of the rounds without a price to judge | ARS, ARST, AUDD, BRLT, BTCLN, CBBEPK2E…, CLPX, EURC:GAQR, FIDR, GYEN, IDRT, KALE, KES, PEN, SSLX, TZS, XCHF, abUSDC, acCELO, aeETH, aeUSDC, apMATIC, apUSDC, apUSDT, asSOL, asUSDC |

We measured a reference for XLM only. This was made after seeing the holdout and describes it. It does not predict the future. The worst: SSLX with 48 freezes, and PEN, frozen for 32.5% of the time. [Each asset with its numbers](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/README.md#which-assets-the-rule-fits), or `assets` in `results.json`.

## Compared with Blend's previous-round rule

Blend's adapter compares a price with the one round before it and refuses a jump above a limit, 10% for USTRY, CETES and EURC at YieldBlox. We ran that on the same rounds, following the adapter's deployed code. On the YieldBlox reserves:

- **Blend's rule refused the first round of all four bad prints too**, and it stayed quiet on all five false alarms. On single-round errors it does as well as Firebreak and interrupts less.
- It fails when the bad price is published twice. That happened once in ten months, on 22 Feb, and it cost $10.87M.
- YieldBlox had the check switched off for XLM and AQUA.

The adapter refuses a single jump by itself. Firebreak needs someone to trigger it, but it still knows the price is wrong at the second print.

## Generated attacks

12 shapes, 3 sizes, 40 starting points on each of the six reserves. None was used to choose the numbers. A price is harmful once it is 17% off: 1 / (0.90 x 0.95), where borrowing and walking away starts to pay. Each cell is **Firebreak / Blend's rule**: how often the rule tripped no later than the first harmful round, and how often Blend's rule let no harmful price through.

| Shape | up to 1.25x | up to 2x | up to 100x |
|---|---|---|---|
| single spike; oscillation, every other round | 100% / 100% | 100% / 100% | 100% / 100% |
| double print; low spike, two rounds; long poison, 4 h; ramp over 30 min; 5% every 15 min; silent 20 min, then jump | 100% / 0% | 100% / 0% | 100% / 0% |
| ramp over 4 h | 2% / 0% | 100% / 0% | 100% / 0% |
| ramp over 24 h | 0% / 0% | 1% / 0% | 100% / 0% |
| staircase, 7% every 55 min | 20% / 0% | 20% / 0% | 20% / 0% |
| silent 100 min, then jump | 0% / 0% | 0% / 0% | 0% / 0% |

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

- **Real:** the deployed code of Blend's pool and YieldBlox's adapter, every USTRY and XLM round, the attacker's 12 pool requests since 20 Feb 17:02 with their order, and the adapter's settings.
- **Reconstructed:** pool liquidity, the USTRY collateral factor of 0.90 (the attacker's own 20 Feb borrow needed at least 0.88), other USTRY settings, which are today's, the backstop, and the contract that stores the recorded prices.
- **Assumed:** the attacker keeps the same timing, order and amounts. A trigger in the same second as a borrow counts as too late.

This is not a replay of the full historical ledger state. We found no practical free source for it.

## Second experiment: with a reference price

**Made after seeing the holdout, so it is not blind.** We added it because four of the five false alarms were XLM. `thresholds.json`, `decide()` and everything above are unchanged. Three settings were run: no reference, a reference added, and a reference required (`require_ref`: no trip unless a fresh reference also disagrees).

**One number differs: `ref_max_dev_bps` is 690 instead of the frozen 750.** At 750 one step down could lock an honest pool, and the contract now refuses that. We did not tune 690 on these results, but it was chosen after the results at 750 had been seen. Both runs are in the file.

The reference is Reflector's external feed (exchange prices): 87,057 rounds from 19 Feb to 21 Dec 2026, for XLM and EURC, fresh for 99.2% of their rounds. The same operators run both feeds, so it is independent in its price sources and not in who signs.

This table is the same at 690 and at 750.

| Reserve | Reference in this data | Freezes before | Freezes with `require_ref` | False alarms removed | Bad prints then missed |
|---|---|---|---|---|---|
| XLM | Reflector external | 4 | 0 | 4 of 4 | none occurred |
| EURC | Reflector external | 1 | 1 | none occurred | 0 of 1 |
| USTRY | none | 1 | 0 | none occurred | **1 of 1, the $10.87M incident** |
| USDGLO | none | 1 | 0 | none occurred | **1 of 1** |
| AQUA | none | 2 | 0 | 1 of 1 | **1 of 1, the 94x print** |
| CETES | none | 0 | 0 | none occurred | none occurred |

- Switched on for all six reserves, `require_ref` removes all five false alarms and misses three of the four bad prints. **Without a reference it means no protection.** AQUA's false alarm goes away only because AQUA can no longer trip at all.
- Adding a reference without requiring it removed no false alarm and caught the same bad prints. It made the XLM false alarms worse: see the next part.

### The cost of one reference: some freezes wait for the DAO

If the reference contradicts the median when the incident opens, the contract can't tell which one is right. With a single reference it then refuses every `recover`, and **only the DAO can reopen the pool**. Two references that agree avoid this. With the reference added but not required:

| | at 690 | at 750 |
|---|---|---|
| Four XLM false alarms, triggered on the first round that trips | **3 of 4 need the DAO** (28 May, 29 May, 4 Dec) | 0 of 4 |
| The same, triggered on some later round | the same 3 | 2 of 4 (29 May, 4 Dec) |
| Generated attacks, first round | 4 of 2,873 runs | 10 of 2,873 |
| Generated attacks, some later round | 1,417 of 2,873 runs | 1,394 of 2,873 |

- **The stricter value makes this cost much bigger.** In the three XLM cases the reference agreed that the price had really moved, and the pool would still have stayed frozen until the DAO acted.
- Anyone may trigger, on any round that trips, so a stranger can pick a late round on purpose.
- One wrong reference is enough: if it is off while the feed is right, only the DAO can reopen the pool. That did not happen in this data.
- With `require_ref`, no freeze in the ten months needed the DAO at either value. Without a reference none is of this kind. The file lists 3 XLM freezes at 690 and not 4, because the assumed 7-day wait after 28 May covers the one on 29 May. That is not an improvement.

### Freezes that measure from the wrong level, without a reference

A price can step down by just under the limit, stay there for about 11 rounds, and come back. The return then trips the rule, and only the DAO can end that freeze. Among the pool's reserves this happened in none of 13 freezes in 13 months. On other assets 2 of 100 freezes in the calibration data and 8 of 201 in the holdout came after such a step down, and all recovered. The mirror case, a step up, occurred 3 times on other assets, and one (SSLX, 23 Mar) did not recover within the week. Zero in this data does not mean an attacker can't cause it.

### USTRY on 22 Feb, with the price RedStone had on-chain

An adapter of RedStone, `CA526Y2N…`, held USTRY at 1.057861, 15.3 hours old, and did not follow the 106.74 print. With that price, `require_ref` trips on the first bad round, **but only if the policy accepts a reference up to 25 hours old**. With a 13-hour limit it is stale and the incident is missed. That adapter does not have the interface Firebreak reads, so this is a what-if. The token's issuer seems to write a price of its own, and that one was 12 seconds old: [the token of February](second-sources/README.md#the-token-of-february).

### Generated attacks, XLM and EURC

The same shapes, sizes and starting points, 80 runs a cell (77 to 79 in five of them). Share caught no later than the first harmful round, for 1.25x / 2x / 100x. The attacker is assumed unable to move the reference.

| Shape | No reference | Reference added | `require_ref` |
|---|---|---|---|
| ramp over 4 h | 4 / 100 / 100% | 100 / 100 / 100% | 100 / 100 / 100% |
| ramp over 24 h | 1 / 1 / 100% | 100 / 100 / 100% | 100 / 100 / 100% |
| staircase, 7% every 55 min | 38 / 38 / 38% | 100 / 100 / 100% | 100 / 100 / 100% |
| silent 20 min, then jump | 100 / 100 / 100% | 100 / 100 / 100% | 99 / 99 / 99% |
| silent 100 min, then jump | 0 / 0 / 0% | 0 / 0 / 0% | 0 / 0 / 0% |
| the other seven shapes | 100 / 100 / 100% | 100 / 100 / 100% | 100 / 100 / 100% |

The slow moves and the 7% steps are now caught. **Silence and then a jump is still missed every time,** because the rule stops for lack of history before it looks at the reference.

### Which references a contract can read on mainnet

Read on 21 Dec 2026. Reflector's external feed has XLM and EURC every 5 minutes. RedStone has XLM, EURC, USTRY, CETES and USDC; all but XLM and USDC can be 12 hours old. Chainlink has XLM, USDC and EURC ([tried with RedStone](second-sources/README.md) later). Band has XLM, with an interface we don't support. **For USDGLO and AQUA we found none,** so `require_ref` would switch protection off. We could not establish whether RedStone's USTRY and CETES prices come from the fund's value or from a market.

### Recommended setting

| Reserve | Reference | `require_ref` |
|---|---|---|
| XLM | Reflector external | **true**. Added without being required, it would have left the pool waiting for the DAO in 3 of the 4 false alarms. A real disagreement can still leave the pool waiting |
| EURC | Reflector external, if the DAO can act quickly. Otherwise none | false. It had no false alarm to remove, and requiring it gives up protection whenever the reference is late (0.8% of rounds) |
| USTRY, CETES | RedStone, 13-hour limit, in shadow mode first | false. A stale reference would switch protection off. A lasting gap of more than 6.9% between RedStone and the market would freeze the pool until the DAO acts |
| USDGLO, AQUA | none exists | false. Expect a false alarm on AQUA when the market moves fast |

**Adding one reference is a trade.** It catches the slow attacks, and in return some freezes wait for the DAO. A pool whose DAO needs days to act should use two references that agree, or none. We have since run the lock's rule with RedStone, with Chainlink and with both on three months of prices: [second price sources](second-sources/README.md).

The recommendation comes from the same ten months it is judged on. XLM's four false alarms are a small sample, and no bad XLM print occurred, so the holdout can't show what `require_ref` costs there. The USTRY and CETES row is a judgement: we have not run RedStone's prices over the holdout. The references are in USD while the DEX feed is in USDC, so a USDC depeg beyond 6.9% would trip every asset that has a reference.

## Examples for two pools

Both were made after seeing the holdout, neither pool's owners have endorsed them, and the results above are unchanged by them.

- [etherfuse-example.md](etherfuse-example.md): the five reserves of Etherfuse's pool. The result is weak: one false alarm, one late price missed, and no bad print to catch.
- [fixed-v2.1-example.md](fixed-v2.1-example.md): Fixed v2.1, the largest opened Blend pool. It recommends Shadow only: no bad print occurred on that feed, so nothing shows that a live policy would have helped.
