# Evaluation

The question: was the rule built to fit the attack it is shown on? Partly. The median rule was designed after the February incident was public, so the incident is **not** unseen data. What can be tested is whether the numbers, chosen only on earlier rounds, behave on the ten months that followed.

| File | What it is |
|---|---|
| `thresholds.json` | The frozen numbers, the rule that picked them and the known bias. Committed in f97b9de before anything below was run, unchanged since. |
| `results.json` | Every freeze with its price, every asset, the attack matrix. |
| `results-with-reference.json` | A second experiment, made after seeing the holdout. See the last section. |
| `replay-yieldblox.json` | The incident on Blend's own WASM, for each response time. |
| `live-shadow.jsonl` | The bot's live log. |
| `real-loans/` | Every loan three mainnet pools gave from 17 to 27 December 2026, judged by the rule, and a test of a limit per hour. |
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

## Data

Every round of Reflector's Stellar-DEX feed that Horizon still holds, for every asset, taken from the feed's own `set_price` transactions.

| | Rounds | From | To | Missing |
|---|---|---|---|---|
| Calibration | 29,022 | 12 Nov 2025 | 20 Feb 2026 | 14 gaps, longest 90 min |
| Holdout | 87,339 | 21 Feb 2026 | 21 Dec 2026 | 93 gaps, none over 30 min |

- Until late February 2026 the feed repeated the last price when nothing traded: 73% to 78% of all prices were the same as in the round before. That fell to 27% to 28% in March and April and to 2% or less since May; such rounds now mostly have no price (`node scripts/feed-repeats.ts`). So neighbouring rounds are not independent samples, above all in the calibration data.
- Many thin assets have long stretches with no price. The feed dropped 19 assets on 7 Sep. Those stretches show as "blind" below.
- This first run used no reference price, so `require_ref` is not part of it. The second experiment at the end adds one.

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
- **needs a reference**: up to three a quarter, or one that needed the DAO. Consider `require_ref`. We measured it for XLM only, in the second experiment at the end.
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

## Second experiment: with a reference price

**Made after seeing the holdout, so it is not blind.** We added it because four of the five false alarms were XLM. `thresholds.json`, `decide()` and everything above are unchanged. One number differs here: `ref_max_dev_bps`, which only matters when a policy has a reference, is **690 instead of the frozen 750**. Three settings were run: no reference, a reference added, and a reference required (`require_ref`: no trip unless a fresh reference also disagrees).

**Why 690.** A security review found that with references the limit has to be a little smaller than the recovery band. Otherwise one step down could lock an honest pool. The contract now refuses policies that break this (`refs_fit_band`). At a band of 750 that rules out 750, and 690 is the recommended value. We did not tune it on these results, but it was chosen after the results at 750 had been seen. Both runs are in the file: 690 at the top level, 750 under `at_ref_max_dev_bps_750`.

The reference is Reflector's external feed (exchange prices), as it was recorded on-chain: 87,057 rounds from 19 Feb to 21 Dec 2026. It covers XLM and EURC and was fresh for 99.2% of their rounds. The same operators run both feeds, so it is independent in its price sources and not in who signs.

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
- At the four XLM false alarms the reference was 0.1% to 1.8% from the feed's price. The last XLM price RedStone had written on-chain was within 4% each time.

### The cost of one reference: some freezes wait for the DAO

If the reference contradicts the median when the incident opens, the contract can't tell which one is right. With a single reference it then refuses every `recover`, and **only the DAO can reopen the pool**. Two references that agree avoid this. The results file marks such a freeze `dao_only` and gives no length for it, because how long a DAO takes is unknown. To carry on, the run opens no new incident on that asset for about 7 days, the same assumption as in the first run.

With the reference added but not required:

| | at 690 | at 750 |
|---|---|---|
| Four XLM false alarms, triggered on the first round that trips | **3 of 4 need the DAO** (28 May, 29 May, 4 Dec) | 0 of 4 |
| The same, triggered on some later round | the same 3 | 2 of 4 (29 May, 4 Dec) |
| Other reserves | 0 | 0 |
| Generated attacks, first round | 4 of 2,873 runs | 10 of 2,873 |
| Generated attacks, some later round | 1,417 of 2,873 runs | 1,394 of 2,873 |

With `require_ref`, no freeze in the ten months needed the DAO at either value. The attack counts are 4 and 11 on the first round and the same as above on a later one.

- **The stricter value makes this cost much bigger.** In the three XLM cases the reference agreed with the feed that the price had really moved. The pool would still have stayed frozen until the DAO acted. At 750 all four reopened by themselves.
- The file lists 3 XLM freezes at 690 and not 4, because the assumed 7-day wait after 28 May covers the one on 29 May. That is not an improvement.
- Anyone may trigger, on any round that trips, so a stranger can pick a late round on purpose. In the attacks this covers every long poison, 5% or 7% staircase and slow ramp, and most 30-minute ramps.
- One wrong reference is enough. If the only reference is off by more than the limit while the feed is right, the rule trips and only the DAO can reopen the pool. That did not happen in this data.
- Without a reference no freeze is of this kind.

### Freezes that measure from the wrong level, without a reference

A price can step down by just under the limit, stay there for about 11 rounds, and come back. The median has moved to the lower level by then, so the return trips the rule with the lower level as its baseline. If the price stays where it always was, only the DAO can end that freeze. We counted freezes where an older level came back within the median's 19 rounds:

| | Freezes | After a step down | of those, did not recover |
|---|---|---|---|
| Pool reserves, calibration | 4 | **0** | 0 |
| Pool reserves, holdout | 9 | **0** | 0 |
| Other assets, calibration | 100 | 2 | 0 |
| Other assets, holdout | 201 | 8 | 0 |

So it did not happen on a pool reserve in 13 months, and nowhere did a step down end with the DAO. The mirror case, a step up that comes back down, occurred 3 times on other assets in the holdout. One of them (SSLX, 23 Mar) did not recover within the week. Zero in this data does not mean an attacker can't cause it.

### USTRY on 22 Feb, with the price RedStone had on-chain

RedStone's adapter `CA526Y2NQWGWVVQ7RFFPGAZMU66PSYJ3UC2MTVAV4ZU7OM5BOPHDXUSG` held USTRY at 1.057861, written on 21 Feb 08:55:15 (transaction `6433659d5c22e5156afffbc507ea540a96765bb23df2454a0bb34090fdce2b87`), and did not follow the 106.74 print. With that price, `require_ref` trips on the first bad round, **but only if the policy accepts a reference up to 25 hours old**. The price was 15.3 hours old at that moment. With a 13-hour limit it is stale and the incident is missed. That adapter does not have the interface Firebreak reads, so this is a what-if and not something that could have run then. We looked at these two days only, and here at RedStone's price only. The token's issuer seems to write a price of its own, and that one was 12 seconds old: [the token of February](second-sources/README.md#the-token-of-february).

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

These shares are the same at 690 and at 750. The slow moves and the 7% steps are now caught. Silence and then a jump is still missed every time, because the rule stops for lack of history before it looks at the reference. The 99% is one run where the reference was stale, so the trip came late.

### Which references a contract can read on mainnet

Read on 21 Dec 2026 by simulated calls from an account with no permissions. None asked for authorisation or a payment.

| Source | Covers | Notes |
|---|---|---|
| Reflector external `CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN` | XLM, EURC | Every 5 minutes. Works with Firebreak |
| RedStone `CBMGLKUQZVSAIL5CPDDAWSUY7MAKXISHMOZEVLMBUWBMFGHRJSR4WYRF` | XLM, EURC, USTRY, CETES, and USDC | Works with Firebreak. Since 9 November 2026 XLM is refreshed every 10 minutes and USDC every 5. The others can be 12 hours old, so the age limit must be about 13 hours |
| Band `CCQXWMZVM3KRTXTUPTN53YHL272QGKF32L7XEDNZ2S6OSUFK3NFBGG5M` | XLM | Different interface, not supported |
| None found | **USDGLO, AQUA** | `require_ref` would switch protection off |

Chainlink is also live on Stellar, with XLM, USDC and EURC. [We tried it with RedStone](second-sources/README.md) later. We could not establish whether RedStone's USTRY and CETES prices come from the fund's value or from a market. We found no statement of fees for RedStone or Band.

### Recommended setting

| Reserve | Reference | `require_ref` |
|---|---|---|
| XLM | Reflector external | **true**. Added without being required, it would have left the pool waiting for the DAO in 3 of the 4 false alarms. A real disagreement can still leave the pool waiting |
| EURC | Reflector external, if the DAO can act quickly. Otherwise none | false. It had no false alarm to remove, and requiring it gives up protection whenever the reference is late (0.8% of rounds) |
| USTRY, CETES | RedStone, 13-hour limit, in shadow mode first | false. A stale reference would switch protection off. A lasting gap of more than 6.9% between RedStone and the market would freeze the pool until the DAO acts |
| USDGLO, AQUA | none exists | false. Expect a false alarm on AQUA when the market moves fast |

**Adding one reference is a trade.** It catches the slow attacks, and in return some freezes wait for the DAO. A pool whose DAO needs days to act should use two references that agree, or none. For XLM, EURC, USTRY and CETES we found at most two that Firebreak can read: Reflector external and RedStone for XLM and EURC, RedStone alone for USTRY and CETES. Chainlink is a further one for XLM and EURC. We have since run the lock's rule with RedStone, with Chainlink and with both on three months of prices for XLM, USDC and EURC: [second price sources](second-sources/README.md).

The recommendation comes from the same ten months it is judged on. XLM's four false alarms are a small sample, and no bad XLM print occurred, so the holdout can't show what `require_ref` costs there. The USTRY and CETES row is a judgement: we have not run RedStone's prices over the holdout. For USTRY we ran the issuer's own feed over [13 months](second-sources/README.md#the-token-of-february). Both references are in USD while the DEX feed is in USDC, so a USDC depeg beyond 6.9% would trip every asset that has a reference.

## Example for one more pool

[etherfuse-example.md](etherfuse-example.md) applies the frozen thresholds to the five reserves of Etherfuse's Blend pool, on the two feeds that pool reads. It is an example that Etherfuse has not endorsed, it was made after seeing the holdout, and its result is weak: one false alarm, one late price missed, and no bad print to catch. `results.json` and `results-with-reference.json` are unchanged by it.

## Example for the live pool

[fixed-v2.1-example.md](fixed-v2.1-example.md) compares policies for Fixed v2.1, the largest opened Blend pool, on the feed that pool reads. Its owners have not endorsed it, and it was made after seeing the holdout. It recommends Shadow only: no bad print occurred on that feed, so nothing shows that a live policy would have helped. The published results above are unchanged by it.
