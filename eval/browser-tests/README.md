# The browser's stand-in against Stellar's own host

The page [Run our tests](../../packages/web/src/pages/Test.tsx) runs the deployed contract files in the visitor's browser. Stellar's network isn't there, so a small [stand-in](../../packages/web/src/lab/host.ts) answers what the contracts ask of it. If it answered differently from the network, the page's numbers would mean little.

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

## The copy of a real pool

The page [Copy of a real pool](../../packages/web/src/pages/RealCopy.tsx) uses the same stand-in, with two more of the network's functions, for a copy of Fixed v2.1. It has its own comparison. [A run on GitHub](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52336298833) repeated 52 stories with 919 calls on Stellar's own host: the page's four lies without and with our lock, and lies of 1 to 22 rounds at one source and at both. After every call it compared the answer, what the pool, its price contract, its admin contract, the lock, the policy engine and the contract in between have stored, and what the pool, our three contracts and the made-up people hold. There was no difference. `real-copy.json` holds the counts.

[A later run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52358535138) did all of it on newer books too, those of 28 December 2026, 18:31 UTC, ledger 66,238,236. Again 52 stories with 919 calls, and no difference: `real-copy-now.json`.

- Simulated on both sides: the two price sources, the insurance fund and all signatures. On Stellar's side the tokens are the network's own.
- Not compared: fees, limits, events, and how long data is kept.
- The page reads the pool's newest books when it opens, if the network answers. Those are newer than both sets that we compared, the saved one of 28 December 2026, 00:03 UTC, and the one above.
- It is one pool at two moments. Three other runs that day did report differences, and all of them came from our own scripts. In the first two the comparison had not written down the first money given to a borrower, and had not opened the borrowers' balances. The [first try on the newer books](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52357953300) was red because our script had put the made-up owner in on one side only.

Repeat it with [evidence-real-copy.yml](../../.github/workflows/evidence-real-copy.yml).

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

The whole run is [evidence-browser-compare.yml](../../.github/workflows/evidence-browser-compare.yml).
