# Judge guide

**Firebreak is a lock that a lending pool on Blend's code puts in front of its loans: when someone fakes a sudden price jump, the lock refuses the loan, and no money leaves the pool.**

**What's new:** Blend's code stays as it is. The lock becomes the pool's admin and keeps Blend's own `min_collateral` setting at its maximum, so Blend itself refuses every loan, and every withdrawal of collateral while in debt, that doesn't come through the lock. The lock lowers the setting for one request whose prices pass, inside the same transaction, and raises it again. No bot has to watch, and the pool keeps its price feed ([the code](contracts/firebreak-door/src/lib.rs#L635-L708)).

<!-- top:start (scripts/proof-table.ts) -->
Every price source lied to two equal test pools in the same second. The pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/7139586def1cd33dc9b9e6991872ff6e423422fae18d3cbbf07139ba12bc6841); the pool with lock v3, the current version, [refused](https://stellar.expert/explorer/testnet/tx/9fe30926188dca037cbe87bdf2382873708066a37224ad992839eb2ce94ed14e). The lock refuses in one of two ways. A loan not covered at the worst recent price fails, and nothing moves (error #8, as here). A price that jumped, is too old or has no second source that agrees is refused inside a transaction that succeeds, answers `Refused` (`Abnormal`) and lends nothing.
<!-- top:end -->

Watch [the film](https://youtu.be/k7PmEADaBLE) first.

## Three steps

**First, replay the real attack** (Git, Node 22.18 or newer, no key, about five seconds):

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
node eval/mainnet-replay/replay.ts
```

On real prices from Stellar's main network, read-only: the lock's loan rule refuses all three loans of the 22 February 2026 attack, and since then it refused an honest price at 11 of 88,958 rounds (0.012%). It covers the loan rule, not v3's liquidation change.

**Second, try to steal from it:** open https://firebreak-stellar.vercel.app/#/rob. Pretend money, no wallet. Two equal test pools get your false price: the one without the lock pays, the one with it refuses.

**Third, ask the lock's price check about XLM:**

```sh
npx firebreak-check XLM
```

## If you want more

**No wallet, no install:**

- ["Play it all for me"](https://firebreak-stellar.vercel.app/#/rob/play): the second step, played for you. Both pools still pay an honest loan afterwards.
- [Stellar Lab](https://lab.stellar.org/smart-contracts/contract-explorer?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&smartContracts$explorer$contractId=CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z;;) marks lock v3 "Verified Build": the deployed file matches GitHub's signed build of our code. It says nothing about whether the code is right.
- ["Check all"](https://firebreak-stellar.vercel.app/#/proof): your browser asks Stellar whether the transactions behind our claims exist and ended as we say.
- ["Fake the price"](https://firebreak-stellar.vercel.app/#/copy): a copy of a real pool, asked for the same loan with and without the lock, at an assumed price. Two of the four lies get past the lock: every source lying for the whole window, and somebody in debt taking their security out straight at the pool, past the switch (the lock's version for open pools), which checks new loans only. v3 changes liquidations, and adds a strict mode that is off by default, not how loans are judged, so it stays two of the four.

**Run more, on Windows Git Bash:**

```sh
npm ci --prefix packages/sdk
node scripts/worst-price-log.ts check story   # the paid and the refused request, read from the network again
bash scripts/verify.sh                         # every recorded transaction against the network
node scripts/proof-table.ts --check            # every number on these pages against its source
gh attestation verify deployments/wasm/firebreak_door_v3.wasm --repo Dakshhhhh-ops/firebreak   # GitHub's signature: who built the lock's file, from which commit
```

**Proofs** ([kani.yml](.github/workflows/kani.yml), Kani on the lock's checks around the frozen math; bounds in [crates/firebreak-proofs](crates/firebreak-proofs/README.md#the-lock)):

- `the_range_is_the_lowest_and_highest_price`: the worst prices are the lowest and the highest real price of the rounds the policy judges. Not proven: more rounds than a feed returns.
- `covered_at_the_worst_prices_means_covered_at_any`: covered at the worst prices means covered at every mix of prices inside the ranges. Not proven: more than two assets, and exact products of Blend's amounts and prices, which the proof replaces by their rules (sign, growth).
- `two_clock_hours_never_pass_more_than_the_cap`: no sixty minutes let more than the ceiling out, as the lock counts it. Not proven: turning Blend's shares into tokens.
- `the_door_is_closed_after_every_request`: `forward()` leaves `min_collateral` at `CLOSED` whenever it ends well. Not proven: the pool, engine and feeds themselves, which may answer anything here.

**Read:** [Limits](README.md#limits), where it loses · [Liquidations](README.md#liquidations) · [More for judges](docs/JUDGE-MORE.md): the four criteria, claims to check, market fit · [Price sources](docs/SOURCES.md): independence, what fails, false alarms, EURC · [Add it to your protocol](docs/INTEGRATE.md): a Blend pool, your own contract or your app, without reading the repo
