# Judge guide

**Firebreak is a lock that a lending pool on Blend's code puts in front of its loans: when a price is pushed, the check inside it refuses the loan, and no money leaves the pool.**

<!-- top:start (scripts/proof-table.ts) -->
Every price source lied, at two equal test pools in the same second: the pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/b26e44930513c435e0aecd574f53bfd38be869d59c7c5268b34dd751ed038b36), the pool with the lock [refused](https://stellar.expert/explorer/testnet/tx/9fd322c7c6a81a630dfb8b6a34ad2e586e2efb334a7118d40993a1914d5e491e).
<!-- top:end -->

## Press: no wallet, no install

1. **["Play it all for me"](https://firebreak-stellar.vercel.app/#/rob/play):** two test pools, every price source lies. The pool without the lock pays, ours refuses, and both still pay an honest loan.
2. **["Check all"](https://firebreak-stellar.vercel.app/#/proof):** your browser asks Stellar whether the transactions behind our claims exist and ended as we say.
3. **["Fake the price"](https://firebreak-stellar.vercel.app/#/copy):** a copy of a real pool, asked for the same loan with and without the lock, at an assumed price. Two of the four lies get past the lock.

## Run: Git, Node 22.18 or newer, on Windows Git Bash

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak && npm ci --prefix packages/sdk
node scripts/worst-price-log.ts check story   # the paid and the refused request, read from the network again
bash scripts/verify.sh                         # every recorded transaction against the network
node scripts/proof-table.ts --check            # every number on these pages against its source
```

## Read

[Limits](README.md#limits), where it loses · [Liquidations](README.md#liquidations) · [More for judges](docs/JUDGE-MORE.md): the four criteria, claims to check, market fit
