# Live log of the forward test

Written by the recorders in [`forward-test.yml`](https://github.com/Dakshhhhh-ops/firebreak/blob/main/.github/workflows/forward-test.yml), one file per job in `logs/`. A job only ever adds lines to its own file, and the history of this branch shows when. The rule they are judged by was published before: [`eval/forward/RULE.md`](https://github.com/Dakshhhhh-ops/firebreak/blob/main/eval/forward/RULE.md).

`summary.json` is the running count. To recompute it from the logs, run `node scripts/forward-score.ts` on `main`.

Two jobs overlap most of the time, so most rounds are here twice. Each job starts with about two hours of older rounds, marked `backfilled`, because the rule needs them to judge the first live one.
