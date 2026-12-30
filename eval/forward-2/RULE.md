# The second forward test: the same rule, no end

The [first forward test](../forward/RULE.md) ended by its own rule on 29 December 2026 at 16:00 UTC. [Its result](../forward/RESULT.md) stays as it is, and that test is not reopened. This is a second record, started afterwards, so the count can keep growing.

| | |
|---|---|
| **Starts** | `start_utc` in [`rule.json`](rule.json), fixed before the start |
| **Ends** | Never by plan: `end_utc` is null. If we stop it, we say when and why in [`CHANGES.md`](CHANGES.md) |
| **Changes** | [`CHANGES.md`](CHANGES.md): the start was moved once, before it |
| **Proof that the start was fixed first** | [`anchor.json`](anchor.json): the commit, and a Stellar testnet transaction that holds the SHA-256 of `rule.json` |
| **Recorder** | [`forward-2.yml`](../../.github/workflows/forward-2.yml) on GitHub only, no key, no secret. Logs on the branch [`live-log-2`](https://github.com/Dakshhhhh-ops/firebreak/tree/live-log-2) |
| **Recompute everything** | `FORWARD_DIR=eval/forward-2 FORWARD_BRANCH=live-log-2 node scripts/forward-score.ts` |

## The rule

Not copied here. [`rule.json`](rule.json) names the published rule file of the first test, [`eval/forward/rule.json`](../forward/rule.json), and the scorer reads everything but the two times from it: the frozen thresholds and their SHA-256, the code hashes, the feeds and assets, and what a round, live round, gap, trip and alarm are. The words are defined in [the first test's RULE.md](../forward/RULE.md#the-words-we-will-use). If any of those files changes, the scorer prints VOID.

## What is different

- No end time, so rounds count from the start up to 20 minutes ago, and the count keeps growing.
- One recorder, on GitHub. The laptop sleeps, so it records nothing here. Every round GitHub misses is counted as not live.
- The hours between the end of the first test and the start of this one were recorded by nobody. They are a gap and we show it as one.

## What we publish

Whatever the logs say: rounds possible, live, late, missing, prices judged, trips, alarms, unjudgeable prices, every gap with its reason. Every alarm counts as false.
