# The lock's price check on mainnet prices

**On 22 February 2026 the lock would have refused all three loans that borrowed $10,871,337 from YieldBlox. Since 21 February 2026, on the feed that Fixed v2.1 and BLNT Fixed read, its price rule refused an honest price at 11 of 88,958 rounds (0.012%), all XLM, on 4 of 312 days. With the second price sources we propose, it refused none from 22 September to 27 December.**

This only reads public mainnet data, and nobody sends anything. Neither pool uses the lock, and their teams had no part in this. One command, no key, nothing to install (Node 22.18 or newer), about half a minute:

```sh
node eval/mainnet-replay/replay.ts           # offline, from the saved prices
node eval/mainnet-replay/replay.ts --fetch   # first reads newer rounds and February's transactions from public servers
```

It prints the figures on this page and writes [`results.json`](../eval/mainnet-replay/results.json) and [`days.csv`](../eval/mainnet-replay/days.csv), one row a day. `node --test eval/mainnet-replay/replay.test.ts` checks that a run gives the saved results again.

The rule is [`decide.ts`](../packages/web/src/lib/decide.ts), the same code as the policy engine that the lock asks before it lends. [`real-loans.test.ts`](../eval/real-loans/real-loans.test.ts) compares its answers with those of our Rust recorder, more than 6,000 on each feed, and [`frozen.test.ts`](../packages/web/src/frozen.test.ts) keeps it byte for byte. The numbers are the frozen ones in [`thresholds.json`](../eval/thresholds.json): the newest price may be at most 7.5% from the median of the 19 rounds before it, and at most 10 minutes old.

## 22 February 2026, YieldBlox

YieldBlox read Reflector's Stellar-DEX feed. The lock judges every asset the borrower holds as collateral, owes or asks for, with the rounds written before the request's own ledger. One refused asset refuses the request. The attacker's collateral was USTRY.

| UTC | Ledger | What happened | The lock |
|---|---|---|---|
| 00:15:22 | 61340315 | Reflector [writes USTRY at 106.74](https://stellar.expert/explorer/public/tx/56466ad66cd5c49a251b9f1c7c0cf6b1b2f62d121b58ff856e2b43673b22be51); the median of the 19 rounds before is 1.0574 | From here on, refuses every request that touches USTRY |
| 00:20:27 | 61340367 | Reflector [writes 106.74 again](https://stellar.expert/explorer/public/tx/a37492555ca2d6c9803718665dba28b2f72a4236277c8dfcb36bf508880d96b3), and the pool's adapter accepts it | Still refuses: 9,994% from the median |
| 00:20:50 | 61340371 | [Loan 1](https://stellar.expert/explorer/public/tx/01c2ba7553c2e22d64adca8849a30f296c76fcd91f49a2eca383113d7d307b8b), 14,000 USDC | **Refused** |
| 00:22:09 | 61340384 | [Loan 2](https://stellar.expert/explorer/public/tx/ae721cacee382bdecac8d2c47286ecd42cb4711f658bb2aec7cba60dc64a31ff), 1,000,196 USDC | **Refused** |
| 00:24:27 | 61340408 | [Loan 3](https://stellar.expert/explorer/public/tx/3e81a3f7b6e17cc22d0a1f33e9dcf90e5664b125b9e61f108b8d2f082f2d4657), 61,249,278 XLM | **Refused** |
| 00:25 | 61340418 | USTRY is back near 1.06 | Lets USTRY through again |

The three loans borrowed $10,871,337, the figure of [eval/replay-yieldblox.json](../eval/replay-yieldblox.json). All three were judged against the round of ledger 61340367. The lock has no race to win here: it answers inside the loan's own transaction. Which transaction wrote each round comes from Horizon and is saved in [`february-txs.json`](../eval/mainnet-replay/february-txs.json). The timeline and the sources are in [DETAILS.md](DETAILS.md#the-incident-22-feb-2026-utc).

**What this does not show.** It asks the price check alone, on the recorded prices. It is not a replay of the whole ledger, and YieldBlox didn't have the lock. The rule was designed after the incident was public (its numbers were chosen on rounds before 21 February: [DETAILS.md](DETAILS.md)), so February is no unseen test. An attacker who knew the lock would move the price in smaller steps, or move a second source too: [what still gets through](../eval/second-sources/README.md#what-is-weak-about-it). On that feed USDC has no price of its own, because the feed quotes in USDC ([CLAIMS](../CLAIMS.md)). So lock v3 with our test pool's settings would refuse every USDC loan there, honest ones too, as `CannotJudge`. A pool like YieldBlox would need a second source that prices its base asset before it could install the lock.

## Every day since 21 February 2026, Fixed v2.1 and BLNT Fixed

Both pools read the same Reflector feed for their three assets, XLM, USDC and EURC. **Method:** we take every round of that feed from 21 February 2026 00:00 to 29 December 2026 07:15 UTC and ask the lock about a request one minute after the round. A refusal there means that any loan that touches the asset, as collateral or debt, would have been refused until the next round. We found no wrong price on this feed in 13 months ([eval/fixed-v2.1-example.md](../eval/fixed-v2.1-example.md#results-on-the-recorded-rounds)), so every refusal is a false alarm.

We count it twice:

- **The price rule alone,** with the frozen numbers and no second source, from 21 February.
- **The whole check of the lock,** as [contracts/firebreak-door](../contracts/firebreak-door/src/lib.rs) does it, with the policies we propose for these two pools: RedStone and Chainlink as second prices, and the pool's own price no further than allowed from the feed ([eval/second-sources](../eval/second-sources/README.md)). Chainlink has been on Stellar since 21 September, so this count starts on 22 September and ends on 27 December, where our saved second prices end.

| Asset | Rounds | Price rule: refused | Couldn't judge | Whole check, 22 Sep to 27 Dec: rounds | Refused | Couldn't judge |
|---|---|---|---|---|---|---|
| XLM | 88,958 | 11 (0.012%) | 0 | 27,658 | 0 | 47 (0.17%) |
| USDC | 88,958 | 0 | 0 | 27,658 | 0 | 6 (0.022%) |
| EURC | 88,958 | 0 | 0 | 27,658 | 0 | 6 (0.022%) |

"Couldn't judge" refuses the loan too: no second price was fresh enough. For the borrower it is the same as a refusal.

**The 11 refusals** came on four days, each time XLM more than 7.5% from its median of the 19 rounds before (about 1.5 hours): 29 May (4 rounds, up to 9.9%), 22 August (3), 28 September (1) and 4 December (3, up to 9.66%). Each day's refusals fell within 35 minutes. `results.json` lists every one with its price and median. With the proposed policies the second price alone decides for XLM, so none of them is refused there.

**Time without a fresh round.** Between rounds the newest price can get older than 10 minutes, and then the lock refuses every request that needs a price. In our saved rounds that was 14.2 hours since 21 February, 0.19% of the time, the longest 36 minutes from 9 November 21:05 UTC. A round missing from our files counts as a gap here, so the real figure may be lower.

**Loan by loan.** From 17 to 27 December the two pools gave 842 loans. The price rule refused none ([eval/real-loans](../eval/real-loans/README.md)), and the whole check with the proposed second prices refused none of 910 requests ([eval/second-sources](../eval/second-sources/README.md#how-we-tried-them)). Newer loans are judged every hour on the branch [`mainnet-log`](https://github.com/Dakshhhhh-ops/firebreak/tree/mainnet-log).

## Limits

- **Rounds, not loans.** We have no record of every loan since February, so we count moments at which a loan would have been refused, not loans that were. A loan that touches XLM, USDC and EURC meets all three rows.
- **The price check only.** The lock's ceiling per hour isn't counted here: [what it refused in ten days](../eval/real-loans/README.md#a-limit-per-hour). Requests that leave no debt, deposits and repayments never meet the check.
- **One request a round,** one minute after it. A request in the last seconds before the next round sees an older price.
- **The proposed policies are ours.** The pools' owners would choose their own, and could choose stricter or looser ones.
- **Saved data.** Before 17 December the rounds come from the price history in `crates/backfill/data`, read from the feed's own transactions; from 17 to 27 December from [eval/real-loans](../eval/real-loans/README.md); after that from `--fetch`, saved in [`recent-exchanges.csv`](../eval/mainnet-replay/recent-exchanges.csv). Public servers keep events for about 7 days, so `--fetch` can't reach further back.
