# The rule, published before the prices exist

Everybody can make a rule look good on old prices. So this file says in advance what we will judge, with which numbers, and what we will publish. The prices it will be judged on did not exist yet when it became public.

| | |
|---|---|
| **Starts** | 27 December 2026, 15:00 UTC (`start_utc` in [`rule.json`](rule.json)) |
| **Ends** | 29 December 2026, 16:00 UTC |
| **Result published by** | 29 December 2026, 18:00 UTC: [the result](RESULT.md), 0 alarms, 100% of the rounds live |
| **Proof that this file is older than the first scored price** | [`anchor.json`](anchor.json): the commit, and a Stellar testnet transaction that holds the SHA-256 of `rule.json` |
| **Recompute everything** | `node scripts/forward-score.ts` |

**This is a short version.** We planned four days from 25 December. Both recorders ran on one laptop, and they stopped on 24 December after the 02:25 UTC round because the laptop was off. They came back on 27 December at 13:35 UTC. That leaves about two days.

## What two quiet days can show

Only that there were no false alarms in two days. They can't show that the rule catches an attack, because there may be no attack.

We also expect no alarm at all. From 21 February to 21 December 2026 the rule stopped the eight assets we score on the Stellar-exchange feed 10 times, the known attack included ([`eval/results.json`](../results.json)). At that rate, two days bring about 0.07 alarms. So a zero is what anyone should expect, and it is not an achievement.

An alarm would not surprise us either. On 22 December, after those ten months, the rule tripped on USDGLO: 14 rounds between 10:15 and 12:00 UTC, which is one alarm by the definition below. You can find it in [`eval/live-shadow.jsonl`](../live-shadow.jsonl).

## The rule

These are the frozen numbers in [`eval/thresholds.json`](../thresholds.json), part `policy`. They were chosen on prices from before 21 February 2026 and have not changed since. SHA-256 of the file:

`24079e41f56f6cae97c4bfa0a9d61cdcc6d3778626582bdd06bb7fed13f1470e`

In words. When a feed publishes a new price for an asset:

1. Take the prices the same feed gave for the same asset in the 100 minutes before it, at most 19 of them.
2. If there are fewer than 9, the rule can't judge.
3. Take the median, the middle one of those prices.
4. If the new price is more than 7.5% away from the median, up or down, the rule **trips**.

It is judged at the moment the Stellar ledger with the new price closed. If the newest price is more than 10 minutes old at that moment, the rule can't judge. No second price source is asked. The code is `decide` in [`decide.rs`](../../contracts/firebreak-core/src/decide.rs), which our contract calls, and its copy in TypeScript, [`decide.ts`](../../packages/web/src/lib/decide.ts). `rule.json` holds the SHA-256 of both.

## What is judged

Two price feeds of Reflector on Stellar mainnet. Each publishes a round of prices every five minutes. We score every asset held by one of the six opened Blend pools in [our census](../../packages/census/snapshots/census-2026-12-24.md) for which one of these feeds has a price. That makes 11 prices every five minutes.

| Feed | Assets we score | Pools that read this price |
|---|---|---|
| Trades on the Stellar exchange, `CALI2BYU…PLE6M` | XLM, USTRY, CETES | YieldBloxV2, Orbit |
| | EURC, AQUA | YieldBloxV2 |
| | USDGLO, PYUSD, TESOURO | None. YieldBloxV2 always counts USDGLO and PYUSD as exactly 1, and Etherfuse reads TESOURO from its issuer's own feed. We score them anyway, so that we don't get to choose |
| Prices from outside exchanges, `CAFJZQWS…N34DLN` | XLM | FixedV2.1, FixedV2, Forex, Etherfuse |
| | USDC | FixedV2.1, FixedV2, Etherfuse |
| | EURC | FixedV2.1, FixedV2 |

**Left out,** because neither feed has a price for them: Orbit's oUSD, and Forex's USDx, EURx and GBPx.

Etherfuse holds USTRY and CETES too, but reads them from the issuer's own feed. We don't judge that feed: our recorders read the messages a feed sends out with each round, and it sent none in the 23 hours we looked at (ledgers 66200583 to 66217583).

None of these pools uses Firebreak, and nobody who runs them is involved. We only read.

## The words we will use

- **Round:** one five-minute slot of one feed. Rounds count from the start time up to, but not including, the end time. That is 49 hours: 588 rounds per feed, 1,176 on both.
- **Live round:** at least one recorder wrote the prices down within 5 minutes after the ledger that carries them closed. A line dated more than 60 seconds before that ledger closed doesn't count, because that recorder's clock is wrong.
- **Late round:** written down after more than 5 minutes. Late rounds are judged too, but counted apart and never as live.
- **Missing round:** in no log at all.
- **Gap:** one or more rounds in a row, on one feed, that are not live. Each gap is listed with its reason: the feed published nothing, no recorder was running, or the recorder had an error.
- **Trip:** the rule says stop for one asset in one round.
- **Alarm:** the first trip of an asset on a feed. It lasts until 6 judged rounds in a row, 30 minutes, had no trip. More trips in that time belong to the same alarm. Our contract asks for more before it reopens a pool, so a real stop could last longer.
- **False alarm:** every alarm. We don't argue any of them away. If there is evidence that a published price was really wrong, we put it next to the alarm, and the count stays as it is.
- **Unjudgeable:** the rule had no answer for one asset in one round. Reasons: no price for the asset in that round, fewer than 9 earlier prices, a price that is too old, a price of zero or less, or two recorders that wrote down different prices. An unjudgeable price is never counted as "no alarm".

**Our bar:** at least 95% of all possible rounds live. Rounds that the feed skipped count against us too.

## What we will publish, whatever happens

- All the counts above, also if they look bad: hours, rounds possible, live, late, missing, trips, alarms, unjudgeable prices.
- Every alarm with its time, price and median.
- Every gap with its reason.
- The raw log of every recorder, with every price.
- The live share of the recorder on GitHub alone. GitHub's public run log carries GitHub's own time next to each round. The laptop's times are only the laptop's word.
- If less than 95% was live, we say so in the same sentence as the result.

## What we promise not to do

- We don't restart, move, shorten or extend the test. There is one test.
- We don't change this file, `rule.json`, the thresholds or the judging code before the end. If one of them changes, the test is void and we say that.
- If a recorder breaks, we may repair it, because it only writes down prices. Each repair goes into `eval/forward/CHANGES.md` with its time and reason.

## How to check us

- `anchor.json` names the commit that made this file public, and the testnet transaction. The time of a Stellar ledger can't be set by us. Both must be older than the start.
- The logs of the recorder on GitHub are on the branch [`live-log`](https://github.com/Dakshhhhh-ops/firebreak/tree/live-log). The laptop's are [`eval/live-shadow.jsonl`](../live-shadow.jsonl) and [`eval/live-shadow-fixed-v2.1.jsonl`](../live-shadow-fixed-v2.1.jsonl).
- Every line has the transaction that published the prices, so each price can be looked up on Stellar.
- `node scripts/forward-score.ts` judges every logged price again and prints the counts.
