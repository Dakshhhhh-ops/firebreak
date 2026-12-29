# Judge guide

**Firebreak is a lock that a lending pool on Blend's code puts in front of its loans: when a price is pushed, the check inside it refuses the loan, and no money leaves the pool.**

<!-- top:start (scripts/proof-table.ts) -->
Every price source lied, at two equal test pools in the same second: the pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/7139586def1cd33dc9b9e6991872ff6e423422fae18d3cbbf07139ba12bc6841), the pool with lock v3 [refused](https://stellar.expert/explorer/testnet/tx/9fe30926188dca037cbe87bdf2382873708066a37224ad992839eb2ce94ed14e). v3 refuses in two ways: a loan that the worst-price rule can't cover fails with error #8 and nothing moves, as here; a price that the check calls abnormal is refused inside a successful transaction that returns `Refused` (`Abnormal`) and lends nothing.
<!-- top:end -->

## First command

```sh
node eval/mainnet-replay/replay.ts      # no key, no install, about five seconds
```

On real mainnet data, read-only: the lock's loan rule refuses all three loans of the 22 February 2026 attack, and since then it refused an honest price at 11 of 88,958 rounds (0.012%). It covers the loan rule, not v3's liquidation change.

## Press: no wallet, no install

1. **["Play it all for me"](https://firebreak-stellar.vercel.app/#/rob/play):** two test pools, every price source lies. The pool without the lock pays, ours refuses, and both still pay an honest loan.
2. **["Check all"](https://firebreak-stellar.vercel.app/#/proof):** your browser asks Stellar whether the transactions behind our claims exist and ended as we say.
3. **["Fake the price"](https://firebreak-stellar.vercel.app/#/copy):** a copy of a real pool, asked for the same loan with and without the lock, at an assumed price. Two of the four lies get past the lock: every source lying for the whole window, and somebody in debt taking their security out straight at the pool, past the switch, which checks new loans only. v3 changes liquidations, and adds a strict mode that is off by default, not how loans are judged, so it stays two of the four.

## Run: Git, Node 22.18 or newer, on Windows Git Bash

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak && npm ci --prefix packages/sdk
node scripts/worst-price-log.ts check story   # the paid and the refused request, read from the network again
bash scripts/verify.sh                         # every recorded transaction against the network
node scripts/proof-table.ts --check            # every number on these pages against its source
gh attestation verify deployments/wasm/firebreak_door_v3.wasm --repo Dakshhhhh-ops/firebreak   # GitHub's signature: who built the lock's file, from which commit
```

## Read

[Limits](README.md#limits), where it loses · [Liquidations](README.md#liquidations) · [More for judges](docs/JUDGE-MORE.md): the four criteria, claims to check, market fit
