# Live log of the second forward test

Written by the recorders in [`forward-2.yml`](https://github.com/Dakshhhhh-ops/firebreak/blob/main/.github/workflows/forward-2.yml), one file per job in `logs/`. A job only ever adds lines to its own file, and the history of this branch shows when. The rule: [`eval/forward-2/RULE.md`](https://github.com/Dakshhhhh-ops/firebreak/blob/main/eval/forward-2/RULE.md).

`summary.json` is the running count. To recompute it from the logs, run `FORWARD_DIR=eval/forward-2 FORWARD_BRANCH=live-log-2 node scripts/forward-score.ts` on `main`.

Two jobs overlap most of the time, so most rounds are here twice. Each job starts with about two hours of older rounds, marked `backfilled`, because the rule needs them to judge the first live one.
