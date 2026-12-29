# The bot

One crate, `crates/watcher`, one binary, `firebreak-watcher`: `shadow`, `shadow-pool`, `summary`, `run`, `replay-feed`, `reconcile`, `incident-report`. The rule is `firebreak_core::decide`; there is no second copy. [The long version](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/handoff/bot.md), as of 28 December 2026.

- `FIREBREAK_BOT_SECRET=S... firebreak-watcher run --policy C... --watch POOL:ASSET` prints JSON for calls, refusals, watcher health and the [durable incident journal](../OPERATIONS.md). Each key needs testnet XLM for fees and nothing else. Several keys, separated by commas, send one trigger each. They must all be different.
- `response_seconds` runs from the close of the first ledger that can hold the bad round to the close of the ledger with the trigger.
- In `eval/live-shadow.jsonl`, count a verdict as live only if the round has `"backfilled": false` and closed after the thresholds were committed. With `require_ref: true` nothing there can trip, because it reads no references.
- Line types are described at the top of `crates/watcher/src/shadow.rs` and `pool.rs`.

## Watching a real pool in shadow mode

`shadow-pool` records what the policies in one config file would do to one mainnet pool, on the feed that pool reads. It sends nothing on chain and needs no key and nobody's permission. **Example, not endorsed by the pool's owners.**

```sh
firebreak-watcher shadow-pool --once   # catch up, then stop
firebreak-watcher shadow-pool          # keep going, poll every 20 s
firebreak-watcher summary              # counts, as JSON
```

Run them from the repo root. The defaults are the config `crates/watcher/policies/fixed-v2.1.json` and the log `eval/live-shadow-fixed-v2.1.jsonl`.

- **Policy:** XLM has the frozen numbers and Reflector's Stellar-DEX feed as a required reference at 690 bps. USDC and EURC have no reference. Reasons in `eval/fixed-v2.1-example.md`.
- **At every start** it reads the pool's oracle and the adapter's settings, and stops if the pool no longer gets these prices from this feed.
- **Each round** is judged once, with the newest reference on-chain by then. **A wrong reference that lasts less than a round can be missed.**
- **`could_not_judge`** has a reason and is never counted as quiet. **Gaps** get their own line: `rpc_history_expired` if nobody ran it for more than about 7 days, `feed_published_nothing` otherwise.
- **Quote only what `summary` prints.** `live` means written within 5 minutes of the ledger closing. Everything else is `backfilled`.
- **A would-be freeze** that never recovers is assumed closed by the DAO after about 7 days, and the line says so.
- **The pool's own price** is written next to the feed's as `pool_price`: `read`, `refused` or `not_read`. The past can't be asked, so a backfilled round is always `not_read`.

### Alerts

Setup for a lender and the list of alerts: `docs/ALERTS.md`. Code: `crates/watcher/src/alerts.rs`.

- **Off unless a target is in the environment:** `FIREBREAK_ALERT_WEBHOOK`, `FIREBREAK_ALERT_DISCORD`, or `FIREBREAK_ALERT_TELEGRAM_TOKEN` with `FIREBREAK_ALERT_TELEGRAM_CHAT`. Never put one in a config file, a log or a commit.
- An alert follows a recorded line, when a state changes. `<log>.alerts.jsonl` remembers what was raised, ended and delivered, and none of the secret addresses.
- Retries after 5 s, 25 s, 125 s, then every 10 minutes for 24 hours, without holding up the recorder.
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

**The first run took 40 s (8 ledgers), the other four 5 s (1 ledger).** In the first the bot's first check was at ledger 6375840, already tripped, so it had no clean ledger to measure from and printed no `response_seconds`. Quote both numbers: one run at 40 s, four at 5 s. Not "always 5 s".
