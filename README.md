# The lock's price check on real mainnet data, read-only

Every few hours a job reads the newest rounds of Reflector's feed that Fixed v2.1 and BLNT Fixed read, from Stellar's public servers, and judges every round since 21 February 2026 again with the lock's rule ([eval/mainnet-replay/replay.ts](https://github.com/Dakshhhhh-ops/firebreak/blob/main/eval/mainnet-replay/replay.ts) `--fetch`). No key, nothing is sent, and the pools don't use the lock. A false refusal is an honest round that the rule refused.

Last read 2027-01-02T07:15:34Z: 90110 rounds up to 2027-01-02 07:15:00 UTC, false refusals 11 (on 4 days), YieldBlox's February loans refused: 3 of 3.

| Run (UTC) | Result | Newest round | Rounds | False refusals | Why |
|---|---|---|---|---|---|
| [2027-01-02 07:15](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/53264964853) | read | 2027-01-02 07:15:00 UTC | 90110 | 11 |  |
| [2027-01-01 22:28](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/53209428893) | read | 2027-01-01 22:25:00 UTC | 90004 | 11 |  |
| [2027-01-01 13:15](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/53143684341) | read | 2027-01-01 13:15:00 UTC | 89894 | 11 |  |
| [2027-01-01 02:36](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/53076783627) | read | 2027-01-01 02:35:00 UTC | 89766 | 11 |  |
| [2027-01-01 02:28](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/53075949980) | read | 2027-01-01 02:25:00 UTC | 89764 | 11 |  |
| [2027-01-01 01:42](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/53070881821) | read | 2027-01-01 01:40:00 UTC | 89755 | 11 |  |
| [2027-01-01 00:46](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/53064429084) | read | 2027-01-01 00:45:00 UTC | 89744 | 11 |  |
| [2026-12-31 17:49](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/53011546110) | read | 2026-12-31 17:45:00 UTC | 89660 | 11 |  |
| [2026-12-31 15:16](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52988853268) | read | 2026-12-31 15:15:00 UTC | 89630 | 11 |  |
| [2026-12-31 12:45](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52967034494) | read | 2026-12-31 12:45:00 UTC | 89600 | 11 |  |
| [2026-12-31 09:46](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52942212087) | read | 2026-12-31 09:45:00 UTC | 89564 | 11 |  |
| [2026-12-31 04:16](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52899939740) | read | 2026-12-31 04:15:00 UTC | 89498 | 11 |  |
| [2026-12-31 01:23](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52878111365) | read | 2026-12-31 01:20:00 UTC | 89463 | 11 |  |
| [2026-12-30 22:46](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52855813253) | read | 2026-12-30 22:45:00 UTC | 89432 | 11 |  |
| [2026-12-30 19:56](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52828298234) | read | 2026-12-30 19:55:00 UTC | 89398 | 11 |  |
| [2026-12-30 17:16](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52800402313) | read | 2026-12-30 17:15:00 UTC | 89366 | 11 |  |
| [2026-12-30 12:21](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52748850511) | read | 2026-12-30 12:20:00 UTC | 89307 | 11 |  |
| [2026-12-30 11:46](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52743265982) | read | 2026-12-30 11:45:00 UTC | 89300 | 11 |  |
| [2026-12-30 06:16](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52693210021) | read | 2026-12-30 06:15:00 UTC | 89234 | 11 |  |
| [2026-12-30 01:42](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52656673546) | read | 2026-12-30 01:40:00 UTC | 89179 | 11 |  |
| [2026-12-30 00:46](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52648629220) | read | 2026-12-30 00:45:00 UTC | 89168 | 11 |  |
| [2026-12-29 20:30](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52607468774) | read | 2026-12-29 20:25:00 UTC | 89116 | 11 |  |
| [2026-12-29 19:16](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52594405644) | read | 2026-12-29 19:15:00 UTC | 89102 | 11 |  |
| [2026-12-29 12:11](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52517473291) | read | 2026-12-29 12:10:00 UTC | 89017 | 11 |  |
| [2026-12-29 09:44](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52493772890) | read | 2026-12-29 09:40:00 UTC | 88987 | 11 |  |

Every run is a line in `logs/`. `summary.json` is this count for the site, `badge.json` the badge.
