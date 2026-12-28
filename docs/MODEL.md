# A second program that must agree with the contract

**The question:** is every answer of the [lock](DOOR.md) the right one, and is every balance right to the last unit?

We wrote the rules of Blend's pool and of the lock a second time, as a plain program: [`reference.rs`](../contracts/firebreak-door/src/test/reference.rs). Then ten simulated users act at random on Blend's own pool file with the lock in charge, and in the second program at the same time. After every call both must have given the same answer, and everybody must own the same. One unit of difference stops the run: [`compare.rs`](../contracts/firebreak-door/src/test/compare.rs).

**Result, 28 December 2026: 1,085,309 calls compared on the native build and 720,697 on the built files, and we found no difference.** All seeds of this run came from the hash of a ledger that we had named before it existed. The first long run, with the same seeds, was disturbed: a sum in the test itself overflowed, and 54 of its 160 parts broke off. Both runs are [below](#the-runs).

**How independent is it?** The second program was written from the rules: Blend's published code, [DOOR.md](DOOR.md) and [SPEC.md](SPEC.md). Its author had read version 1 of the lock's contract, and not version 2, which is the one compared here. It calls none of the contracts' functions. A rule that is wrong in the documents is wrong in both, and this test can't see it.

These are simulated users, run by us. It is a test, not a sign that anybody wants this.

## What happens in a run

- **Users** deposit, withdraw, pledge collateral, take it back, borrow, repay, take flash loans, start and take over liquidations, and end their own. One to three requests at a time, through the lock and straight at the pool. Many amounts are the largest that may pass, and up to two units more or less.
- **Prices** are recorded ones from mainnet, 13 months of Reflector's feed. We mix in false ones: at one source or several, missing, too old, from the future, in the wrong order, and exactly at the limit of a rule.
- **The owner** changes ceilings, policies and Blend's settings, hands the pool back and installs the lock again. Sometimes the policy engine is gone.
- **Compared after every call:** the answer with its number or reason, the recorded event, all tokens and allowances, all positions, all auctions, the pool's books and settings, its admin, the lock's rules, and what counts against each ceiling.

## The rules of the long run

Written and committed before the run.

1. At least 1,000,000 compared calls, on the native code and on the built files. The calls that set up each case are compared too, but don't count.
2. The seeds come from the hash of mainnet ledger 66225200, which did not exist yet when this was committed. Nobody can pick a nice run.
3. **Failure:** any difference, in any job. A job that breaks off for another reason counts as disturbed, and is listed with its reason, and runs again with the same seeds. We publish every run.
4. The run shows nothing about an answer that never came up. So each job must meet, at the lock, accepted calls, all six reasons for a refusal, a call above the ceiling, a fill that wasn't alone and a lock that isn't installed. Otherwise it fails.
5. How much: five jobs side by side, three on the native code and two on the built files, each with 32 parts of 100 cases with up to 300 steps. The mix of steps doesn't change after this commit. All 13 months of prices.

[The job](../.github/workflows/model-long.yml) waits for the ledger, works out its seeds and runs. One part alone can be repeated with its seed:

```
PROPTEST_RNG_SEED=<seed> PROPTEST_CASES=100 MODEL_STEPS=300 cargo test --locked -p firebreak-door contracts_and_reference_agree -- --nocapture
```

The job also sets `FIREBREAK_PRICES` to the file with 13 months of prices, and for the built files `FIREBREAK_WASM_DIR` to `deployments/wasm`. A small version, two cases that are always the same, runs with every `cargo test`.

## The runs

**[First run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52192579496), 28 December 2026: disturbed.** 54 of the 160 parts broke off, in every job some. The fault was ours, in the part of `compare.rs` that picks the next amount or price: it multiplied a number near the largest one there is, after a request for exactly that number or after a price that is far too large. It broke off while it was choosing, before the call was made. The other 106 parts compared 1,200,743 calls and found no difference. Its lines are in [`run-1-disturbed.txt`](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/model-runs/run-1-disturbed.txt).

We corrected those sums. Nothing else changed, so a part that ended must give the same counts again. The whole run was repeated with the same seeds, as rule 3 says.

**[Second run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52204374915), the same day: no difference.** All 160 parts ended. The 106 that had ended before gave exactly the same counts. 1,085,309 calls ran on the native code and 720,697 on the built files. The lock's file is the one with sha256 `4da09276…`.

A test that only compares refusals would say little. Of all calls, 352,155 went through. These are the 714,629 requests that simulated users sent through the lock:

| Answer, the same in both | Calls |
|---|---|
| Done | 117,735 |
| Refused, `NoRule` | 39,099 |
| Refused, `Abnormal` | 30,222 |
| Refused, `CannotJudge` | 89,263 |
| Refused, `NoSecondSource` | 48,658 |
| Refused, `PoolPriceDiffers` | 39,401 |
| Refused, `EngineFailed` | 28,868 |
| Failed, the lock isn't installed | 77,478 |
| Failed, above the ceiling | 18,257 |
| Failed, a loan or collateral taken beside a filled auction, with a debt left | 5,699 |
| Failed for a reason of Blend's pool or of a token | 219,949 |

The other calls went straight to the pool, or came from the owner. [`run-2-answers.txt`](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/model-runs/run-2-answers.txt) has every kind of call with every answer. To count again, from the saved lines of all 160 parts:

```
bash scripts/count-model-run.sh eval/model-runs/run-2-native.txt
bash scripts/count-model-run.sh eval/model-runs/run-2-built.txt
bash scripts/count-model-run.sh eval/model-runs/run-2-{native,built}.txt
```

**Whose mistakes did it find?** None in the contracts, none in our reading of Blend and none in the second program. Only two sums in the test itself, the ones above, and one of the same kind on the first day. Before the long run we ran many short ones while we wrote the test, with a fixed seed. They showed no difference either. We don't count them.

## What it can't see

- A rule that DOOR.md, SPEC.md or our reading of Blend has wrong. Both programs follow it.
- A mistake that needs something the simulated users never do. The planted mistakes below show some of these.
- Blend's insurance fund and the price sources are stand-ins of ours. The pool, the lock and the engine are real.
- Signatures are given or missing as a whole. What exactly a signature covers has [tests of its own](DOOR-ATTACKS.md#in-the-middle-of-a-request).
- Left out: BLND rewards, new assets and changed settings of an asset, more than one second source per asset, costs and size limits, and data that expires.
- When a call stops without an error number, both sides must stop, but we don't compare why.

## Would it notice a mistake?

We put 89 known mistakes into the code, one at a time, and let only this comparison look. 61 are in the lock, 23 in the rule library, and five in the second program itself. With 100 cases for each, about 10,800 calls, it found 74, all five in the second program among them. It found the same 74 with [one seed](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52187819041) and with [another](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52210947960). A 75th, D51, needs a longer look: it was found with 1,000 cases. Earlier rounds, while the test did fewer different things, found 59, 71 and 74.

The 14 others it can't find:

| Missed | Why |
|---|---|
| C10 to C20, without C11 | These rules reopen a pool or run the automatic stop. The lock never uses them |
| C07, C11 | They need more than one second source |
| D37 | With Blend it changes nothing: a request can't leave somebody with an asset it doesn't name |
| D44 | It needs amounts that these tokens can't have |

Other tests in this repo catch each of these: [scripts/mutants/README.md](../scripts/mutants/README.md). To count again, on a copy, because it changes the code while it runs: `PROPTEST_CASES=100 MODEL_STEPS=300 node scripts/mutants/compare.ts`. With `PROPTEST_RNG_SEED=2` it is the other seed.
