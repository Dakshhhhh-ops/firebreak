# Firebreak

**Firebreak is a lock that a lending pool on Blend's code puts in front of its loans: when someone fakes a sudden price jump, the lock refuses the loan, and no money leaves the pool.**

Who would pay for it: a team opening a new pool on Blend's code, about 282 XLM a year ([the bill](docs/ADOPT.md#what-it-costs-in-xlm)). The free first step: `npx firebreak-check` with the pool's address, read-only on real mainnet data.

Core: `contracts/firebreak-door` (the lock) and `packages/web` (the site); the rest is evidence. [JUDGE.md](JUDGE.md) · [CLAIMS.md](CLAIMS.md) · [docs/MORE.md](docs/MORE.md)

**Check it in three minutes, on Stellar's test network, with pretend money and no wallet:**

1. **Watch it refuse:** [try to steal from the test pool](https://firebreak-stellar.vercel.app/#/rob). The pool without the lock pays, the pool with lock v3 refuses, and an honest loan goes through, each with its transaction.
2. **Check every claim:** on [the proof page](https://firebreak-stellar.vercel.app/#/proof), press "Check all". Your browser reads each claim back from the test network.
3. **One command:** in a clone, `node scripts/verify-claims.ts` (Node 22.18+). No install, no key. It ends in one line, `N/N PASS`, N being every claim it checks.

[What is working now](https://firebreak-stellar.vercel.app/#/status): every part's last result and how old it is, read live.

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/img/press-still.png"><img src="docs/img/press.gif" width="560" alt="Every price source lies, and two equal test pools get the same request. $98.57 is taken from the pool without a lock, and $0 from the pool with it. Afterwards both pay an honest loan of 5 XLM."></picture>

▶ [The film](https://youtu.be/k7PmEADaBLE)

## Three transactions

<!-- top:start (scripts/proof-table.ts) -->
Every price source lied to two equal test pools in the same second: the pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/7139586def1cd33dc9b9e6991872ff6e423422fae18d3cbbf07139ba12bc6841), the pool with lock v3 [refused](https://stellar.expert/explorer/testnet/tx/9fe30926188dca037cbe87bdf2382873708066a37224ad992839eb2ce94ed14e). [Every transaction of that run](CLAIMS.md#the-lock).
<!-- top:end -->

Lock v3 also [refused](https://stellar.expert/explorer/testnet/tx/319e4f112d3af6e9f0b81e09f67cc1eb2b2fba0e6adca2816487f9bb7e166a90) on Reflector's real test-network feed: the answer to "both test price sources are yours".

## Tested on data the rule wasn't built on

- **Live, forward:** the rule [was public first](eval/forward/RULE.md), then 49 hours on live prices: 1,176 of 1,176 rounds, 6,468 prices judged, 0 alarms ([result](eval/forward/RESULT.md); `node scripts/forward-score.ts`).
- **Real loans, on real mainnet data, read-only:** of 912 real loans the price check passed 874. The other 38 it could not judge ([how](eval/real-loans/README.md)). The whole lock is stricter. Of 100 real loans that stayed open, it refuses 12 ([why](docs/MORE.md#limits)).

## Run it

```sh
cargo test --locked -p firebreak-door                         # lock v3
cargo test --locked -p firebreak-door --no-default-features   # earlier lock; CI runs both
```

[`mainnet_copy`](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52942215291) on a copy of mainnet state: false prices `refused: Abnormal` and `refused: NotCovered`; it replays 58 of 58 real mainnet requests ([how](eval/mainnet-copy/README.md)).

No Rust: the same rule in TypeScript, [tested against the Rust](packages/web/src/frozen.test.ts); about a minute:

```sh
node eval/mainnet-replay/replay.ts   # real mainnet prices
npx firebreak-check XLM              # the price check
```

It refuses February's three attack loans, and an honest price at 11 of 88,958 rounds (0.012%).

**Deployed:** lock v3 ([contract](https://stellar.expert/explorer/testnet/contract/CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z)): default build, `worst-price` feature, wasm `5b65c0b3`; tests cover both builds.

## Limits

- Beaten by a lie that lasts 95 minutes, or two lying sources.
- The two pools that lend today fit only [the switch](docs/SWITCH.md): collateral can leave at a false price.
- One owner key by default; testnet also runs a multisig and an [owner delay](contracts/owner-delay/src/lib.rs).
- Unaudited, test network only, 0 outside users. [Every limit](docs/MORE.md#limits)
