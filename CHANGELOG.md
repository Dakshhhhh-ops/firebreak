# Changelog

Every build of the lock (`contracts/firebreak-door`) that runs on the test network. A deployed contract never changes: each new build got a new address and a new record in [deployments](deployments). None is audited, none is on the main network. The files and their hashes: [deployments/wasm/SHA256SUMS](deployments/wasm/SHA256SUMS).

## Lock v3, 29 December 2026

`5b65c0b38cb6a8053bf00974edab5f1e328bf99f46bbb6b398cb31006fa39142`, contract `CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z`, uploaded 29 December 08:58 UTC. Record: [testnet-lock-v3.json](deployments/testnet-lock-v3.json). Release notes: [docs/release/v3-lock.md](docs/release/v3-lock.md).

- Collateral that leaves an account with debt now goes through the price check.
- A liquidator who keeps the debt gets through in a real crash only when every second source is fresh and agrees, and the debt is covered at the worst recent prices.
- An optional strict mode for second sources, off by default.
- Built on Linux with the repository written into the file (SEP-55), and rebuilt byte for byte by [evidence-same-code.yml](.github/workflows/evidence-same-code.yml) in [run 52482353253](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52482353253). GitHub signed it.
- The loan rule is unchanged from the lock of 28 December.

## The lock of 28 December 2026

`3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, contract `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B`, uploaded 28 December 11:32 UTC. Record: [testnet-worst-price.json](deployments/testnet-worst-price.json). Still running, in the pools of the public log.

- Adds the [worst-price rule](docs/WORST-PRICE.md): after the pool answers, the debt must still be covered at the worst prices of the last rounds, about 95 minutes. When both price sources tell the same sudden lie, a loan now gets only what the collateral is really worth.
- Built on Windows. Its file has no `source_repo` entry, so explorers can't match it to this repository by source.

## The earlier lock, 27 December 2026

`4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`, the same source built with `--no-default-features`, uploaded 27 December 20:33 UTC. Record: [testnet-door.json](deployments/testnet-door.json).

- The price check inside each loan: the pool is opened for one request, the request is passed on, and the pool is closed again. Every asset the borrower holds, owes or asks for is judged against a second source, and an hourly ceiling caps what can leave.
- Liquidators who fill and repay in one request go through at any price.
- Without the worst-price rule: when both price sources tell the same lie, it pays.
