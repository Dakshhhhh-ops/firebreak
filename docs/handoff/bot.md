# Bot handoff

One crate, `crates/watcher`, one binary, `firebreak-watcher`: `shadow`, `shadow-pool`, `summary`, `run`, `replay-feed`, `reconcile`, `incident-report`. `firebreak-rs` and `stellar-firebreak` are gone. The rule is `firebreak_core::decide`; there is no second copy.

## Requests

**Evaluation**
- `eval/thresholds.json` needs these top-level fields, named as in `DecideCfg`: `records`, `min_history`, `max_dev_bps`, `max_age`, `ref_max_dev_bps`, `require_ref`. Other fields are ignored. Until it exists, `shadow` records prices only and `replay-feed` stops with an error.
- `eval/live-shadow.jsonl` has three line types, `feed`, `round` and `gap`, described at the top of `crates/watcher/src/shadow.rs`.
- Count a verdict as live only if the round has `"backfilled": false` and closed after the thresholds were committed. `verdict.thresholds_sha256` says which file was used (hashed with LF line ends).
- `verdict` lists only assets that are not `Ok`. `decide(closed_at, last 20 rounds, no refs)` reproduces the rest. With `require_ref: true` nothing in the shadow log can trip, because it reads no references.
- The first run backfilled about 7 days, so the log starts on 14 Dec 2026.

**Integrator**
- `make demo`: `cargo run -p firebreak-watcher -- replay-feed`.
- The old list of folders named `crates/firebreak-rs`. It is gone.
- Borrow 1 is transaction `01c2ba7553c2e22d64adca8849a30f296c76fcd91f49a2eca383113d7d307b8b`. The recorded feed lacked it; it is there now.

**Chain-tools**
- `FIREBREAK_BOT_SECRET=S... firebreak-watcher run --policy C... --watch POOL:ASSET` prints JSON for calls, refusals, watcher health and the [durable incident journal](../OPERATIONS.md). Each key needs testnet XLM for fees and nothing else. Several keys, separated by commas, send one trigger each. They must all be different.
- `response_seconds` runs from the close of the first ledger that can hold the bad round to the close of the ledger with the trigger.

## Watching a real pool in shadow mode

`shadow-pool` records what the policies in one config file would do to one mainnet pool, on the feed that pool reads. It sends nothing on chain and needs no key and nobody's permission. **Example, not endorsed by the pool's owners.**

```sh
firebreak-watcher shadow-pool --once   # catch up, then stop
firebreak-watcher shadow-pool          # keep going, poll every 20 s
firebreak-watcher summary              # counts, as JSON
```

Run them from the repo root. The defaults are the config `crates/watcher/policies/fixed-v2.1.json` and the log `eval/live-shadow-fixed-v2.1.jsonl`.

- **Policy:** XLM has the frozen numbers and Reflector's Stellar-DEX feed as a required reference at 690 bps. USDC and EURC have the frozen numbers and no reference. Reasons in `eval/fixed-v2.1-example.md`.
- **At every start** it reads the pool's oracle and the adapter's settings, and stops if the pool no longer gets these prices from this feed. In the loop it says so and tries again, and records nothing until it fits.
- **Each round** is judged once, when its ledger closed, with the newest reference on-chain by then. A reference that changes between two rounds is seen at the next one, so a wrong one that lasts less than a round can be missed.
- **`could_not_judge`** is written with a reason (`why`) for too little history, a stale or missing price, and a stale or missing required reference. It is never counted as quiet.
- **Gaps** get their own line: `rpc_history_expired` if nobody ran it for more than about 7 days, `feed_published_nothing` otherwise.
- **Quote only what `summary` prints.** `live` means written within 5 minutes of the ledger closing. Everything else is `backfilled`, also when `--once` runs on a schedule less often than that.
- **A would-be freeze** ends on the same evidence the contract asks for. One that never recovers is assumed closed by the DAO after 120,960 ledgers (about 7 days), as in `eval/thresholds.json`, and the line says so.
- **The pool's own price:** right after the newest round, `lastprice` of the pool's oracle is read for each asset and written next to the feed's price as `pool_price`. `state` is `read`, `refused` or `not_read` with a reason. A backfilled round is always `not_read`, because the past can't be asked. Lines from before 24 Dec 2026 lack the field.
- **The pool's status** is read on every poll. A `pool_status` line is written the first time and at each change.
- **These two are additions.** No older field or line type changed, and a program that reads only `watch`, `round` and `gap` works as before.
- Line types are described at the top of `crates/watcher/src/pool.rs`. A round is about 1 kB, so the log grows by about 0.3 MB a day.
- The older recorder, `shadow`, keeps its own log and format. Both can run at once.

### Alerts

Setup for a lender and the list of alerts: `docs/ALERTS.md`. Code: `crates/watcher/src/alerts.rs`.

- **Off unless a target is in the environment:** `FIREBREAK_ALERT_WEBHOOK`, `FIREBREAK_ALERT_DISCORD`, or `FIREBREAK_ALERT_TELEGRAM_TOKEN` with `FIREBREAK_ALERT_TELEGRAM_CHAT`. Never put one in a config file, a log or a commit.
- **Alerts follow the recorded lines,** so they add no second judgement. A state is alerted when it changes, not each round.
- **Memory:** `<log>.alerts.jsonl` next to the log, for the default log `eval/live-shadow-fixed-v2.1.alerts.jsonl`. It has what was raised, ended and delivered, and none of the secret addresses. Delete it and the alerts for what is wrong now are sent again.
- **Each target has its own thread.** Retries after 5 s, 25 s, 125 s, then every 10 minutes for 24 hours. The recorder never waits for them, except `--once`, which waits up to 60 s before it stops. What is left goes out on the next start.
- **Not covered:** nobody is told when the program itself stops.

## How `run` behaves

On each poll it first simulates `trigger` for each `POOL:ASSET`, at a normal price too. If the contract refuses, nothing is sent. If it accepts, every key sends one `trigger`, and all but the first end as AlreadyOpen. While an Active incident is open and someone other than the DAO has taken the pool out of the freeze, `trigger` freezes it again whatever the price is.

If nothing was sent, it goes on, once for each new ledger:

1. It simulates `check`. A ledger it has already handled, or one from a node that is behind, is skipped. If a call fails on the way (network), the same ledger is tried again on the next poll.
2. It simulates `trigger` again, and sends it in the same way if the contract accepts now.
3. If the check did not trip and `trigger` was refused, it simulates `recover` and sends it from one key if the contract accepts.
4. It stays quiet on the refusals that mean "nothing to do": `trigger` NotTripped (3), AlreadyOpen (4), AlreadyFrozen (11); `recover` NoOpenIncident (5), HoldNotElapsed (6), NotRecovered (7), OtherAssetTripping (14).
5. `recover` DaoOnly (13) is final for that incident. It is printed once, and the bot does not try `recover` again for about 100 ledgers (about 8 minutes). Any other refusal is printed once and not repeated while it stays the same.
6. `trigger` EvidenceUnusable (12) is printed once, and the bot still goes on to `recover`.

When something fails:

- **A key without funds** is left out and named once on stderr, by its public key. It is looked up again after a minute. The bot fails only if no key has funds. If the network doesn't take `recover` from one key, the next one sends it.
- **A transaction is valid for 3 ledgers** after the one it was simulated at. The bot waits for all copies together until that is over, at most 20 s, then goes back to the loop and decides again from the chain. Other pools are not watched while it waits.
- **An RPC request** gets 3 s. The bot starts with the URL that answered last. Errors name only the host, because the rest of a URL can hold a key.

It keeps no state that matters. The contract decides again on every call, so a restart or a second bot can't cause a wrong freeze. The default poll is 0.25 s (`--interval`); a ledger closes about every 5 s. In a race it lands in the first ledger after the price, and the order inside that ledger is luck: `docs/RACE.md`. Output lines have `copies` (triggers sent) and `ms` (simulated, signed, accepted). The sending code is `crates/watcher/src/rpc/volley.rs`. Tests for each point are in `crates/watcher/src/bot.rs`.

## Testnet runs, 22 Dec 2026

`bash scripts/scenario-testnet.sh bot` published a bad price on the main feed five times with the bot running. Records in `deployments/testnet.json` `scenario.bot[]`.

| Run | Bad price ledger | Trigger ledger | Response | Bot's own figure |
|---|---|---|---|---|
| 1 | 6375833 | 6375841 | 40 s, 8 ledgers | none |
| 2 | 6375852 | 6375853 | 5 s, 1 ledger | 5 s |
| 3 | 6375866 | 6375867 | 5 s, 1 ledger | 5 s |
| 4 | 6375881 | 6375882 | 5 s, 1 ledger | 5 s |
| 5 | 6375896 | 6375897 | 5 s, 1 ledger | 5 s |

In run 1 the bot's first check was at ledger 6375840, already tripped, so it had no clean ledger to measure from and printed no `response_seconds`. Quote both numbers: one run at 40 s, four at 5 s. Not "always 5 s".
