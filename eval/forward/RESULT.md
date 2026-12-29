# The result

The test in [RULE.md](RULE.md) ended on 29 December 2026 at 16:00 UTC. This is what `node scripts/forward-score.ts` printed at 16:20 UTC, once the 20 minutes it waits for late rounds were over. The counts are also in [result.json](result.json).

```text
Status               ended, from 2026-12-27T15:00:00Z to 2026-12-29T16:00:00Z, counted until 2026-12-29T16:00Z
Hours run            49
Rounds possible      1176
  live               1176 (100%), at or above our bar of 95%. GitHub alone: 1176. Laptop alone: 1176
  late               0
  missing            0
Prices judged        6468 live, 0 late
  unjudgeable        0 live, 0 late
Trips                0 live, 0 late
Alarms               0, all counted as false
Gaps                 0
Recorded verdicts    17871 compared with this recount, 0 different
```

In words: both recorders got every round of the 49 hours, the one on GitHub and the one on the laptop, each on its own. The rule did not trip once, so there were no alarms, true or false. Recounting every price from the logs gives the same answer as each recorded one.

What this shows, as RULE.md says before the first price: no false alarms in two days. It can't show that the rule catches an attack, because there was none.

The raw logs: the recorder on GitHub on the branch [live-log](https://github.com/Dakshhhhh-ops/firebreak/tree/live-log), with GitHub's own time on each round in the public run logs. The laptop's are [eval/live-shadow.jsonl](../live-shadow.jsonl) and [eval/live-shadow-fixed-v2.1.jsonl](../live-shadow-fixed-v2.1.jsonl); their times are only the laptop's word. Recompute: `node scripts/forward-score.ts`.
