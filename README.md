# The lock's price check on real mainnet data, read-only

Every few hours a job reads the newest rounds of Reflector's feed that Fixed v2.1 and BLNT Fixed read, from Stellar's public servers, and judges every round since 21 February 2026 again with the lock's rule ([eval/mainnet-replay/replay.ts](https://github.com/Dakshhhhh-ops/firebreak/blob/main/eval/mainnet-replay/replay.ts) `--fetch`). No key, nothing is sent, and the pools don't use the lock. A false refusal is an honest round that the rule refused.

Last read 2026-12-29T09:44:12Z: 88987 rounds up to 2026-12-29 09:40:00 UTC, false refusals 11 (on 4 days), YieldBlox's February loans refused: 3 of 3.

| Run (UTC) | Result | Newest round | Rounds | False refusals | Why |
|---|---|---|---|---|---|
| [2026-12-29 09:44](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52493772890) | read | 2026-12-29 09:40:00 UTC | 88987 | 11 |  |

Every run is a line in `logs/`. `summary.json` is this count for the site, `badge.json` the badge.
