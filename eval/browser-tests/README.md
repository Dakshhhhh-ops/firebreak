# The browser's stand-in against Stellar's own host

The page [Run our tests](../../packages/web/src/pages/Test.tsx) runs the deployed contract files in the visitor's browser. Stellar's network isn't there, so a small [stand-in](../../packages/web/src/test/host.ts) answers what the contracts ask of it. If it answered differently from the network, the page's numbers would mean little.

So the same transactions also run on [soroban-env-host](https://github.com/stellar/rs-soroban-env), the library that runs contracts on Stellar's nodes, with the same three files. After every transaction we compare:

- the answer: done, the lock's refusal with its reason, or the number of the error
- everything that the lock, the policy engine and both pools have stored
- the balance of every person and contract in both tokens

`results.json` holds the counts, how often each answer came up, the seed of every part and the run on GitHub.

## What it doesn't show

- Fees, limits on size and time, events and how long data is kept are not compared.
- A missing signature and another failure without a number are both called "failed". The comparison doesn't tell them apart.
- Prices and the insurance fund are simulated on both sides. On Stellar's side the tokens are the network's own.
- The cases are random attacks, the page's 14 kinds of test and loans at real past prices. Something else could still differ.

## Would it notice a difference?

Every run starts with cases that are broken on purpose: one unit too much on one side, a wrong error number, and a lock with a planted mistake on one side. If one of them isn't reported, the run stops there.

The first runs on 28 December did report differences. All of them came from the comparison program, not from the contracts or the stand-in:

| Cause | What was wrong |
|---|---|
| Clock | After a step back, one side kept old prices and an old time. |
| Signature numbers | A copied test host starts its random numbers over. It drew a number that the owner had already used, and refused the owner's call. |
| Silent source | Our price source failed with error 1 on one side and without a number on the other. |
| Names | "Not signed" and "failed" were two names for a failure without a number. Now both are "failed". |

For the first three, every run puts the cause back and checks that the difference returns, and that the same case agrees without it.

## Repeat it

```sh
cargo build --release --manifest-path scripts/browser-tests/host/Cargo.toml
bash scripts/browser-tests/compare-broken.sh
bash scripts/browser-tests/compare.sh attacks 1 0 300
```

The whole run is [browser-compare.yml](../../.github/workflows/browser-compare.yml).
