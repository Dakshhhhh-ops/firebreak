# Mistakes that two tools planted in our code

Tests that pass say little until you know that they fail when the code is wrong. So two free tools, [cargo-mutants](https://mutants.rs) and [Stryker](https://stryker-mutator.io), change our code in every way they know: a `<` becomes a `<=`, a function answers nothing, a condition is always true. One change at a time, then all tests run. This page counts what happened, with nothing left out: no sample, no change skipped.

Lock v3 is the build `door-worst-price`. The build `door` is the earlier lock: it doesn't compile v3's worst-price code, so a mistake planted there can only be missed. Count each build on its own: `node scripts/planted-bugs/count.ts run <a run's files>`.

<!-- table:start -->
| | Generated | Did not compile | Noticed | Hung | Missed | Same | Not in this build | Score | Run, at commit |
|---|---|---|---|---|---|---|---|---|---|
| The current lock | 234 | 10 | 223 | 0 | 0 | 1 | 0 | **223 of 224** (99.5%) | [52715820198](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52715820198) at `e79f5aff` |
| The earlier lock (version 2, without the worst-price rule) | 234 | 10 | 156 | 0 | 0 | 0 | 68 | **156 of 156** (100.0%); 156 of the 224 planted that compile, the 68 others sit in v3-only code this build doesn't compile | [52715820198](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52715820198) at `e79f5aff` |
| The switch | 59 | 16 | 43 | 0 | 0 | 0 | 0 | **43 of 43** (100.0%) | [52306856905](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52306856905) at `1bf5ff9d` |
| The rule and its math | 143 | 3 | 137 | 0 | 0 | 3 | 0 | **137 of 140** (97.8%) | [52306856905](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52306856905) at `1bf5ff9d` |
| The policy engine | 199 | 28 | 167 | 0 | 0 | 4 | 0 | **167 of 171** (97.6%) | [52379989870](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52379989870) at `3544a9d4` |
| The guardian | 87 | 6 | 81 | 0 | 0 | 0 | 0 | **81 of 81** (100.0%) | [52379989870](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52379989870) at `3544a9d4` |
| All rows added up, so the code that the current and the earlier lock share twice | 956 | 73 | 807 | 0 | 0 | 8 | 68 | **807 of 815** (99.0%) | the runs above |

Each row is one run, on the code of the commit next to it, and rows from different runs are added up. `node scripts/planted-bugs/count.ts check` fails, and `table` writes nothing, if that code has changed since in more than comments: the files the mistakes were planted in and every other file in the crate's `src/`, but not its tests.


The changes counted as "same", with the reason and the proof:

- `contracts/firebreak-core/src/decide.rs:173:34: replace < with <= in decide`: If two second prices are equally far away, it writes down the same distance again. Proof: [same-core](raw/same-core-0.jsonl), where all tests passed with the change in, with 5,000,000 random cases in every random test that sets no number of its own.
- `contracts/firebreak-core/src/decide.rs:180:20: replace > with >= in decide`: Differs only without any second price. Then there is no middle one to take, and the middle of the rounds stays, as before. Proof: [same-core](raw/same-core-0.jsonl), where all tests passed with the change in, with 5,000,000 random cases in every random test that sets no number of its own.
- `contracts/firebreak-core/src/decide.rs:185:32: replace > with >= in decide`: Differs only without any second price. Then the distance is still 0, and 0 is above no limit. Proof: [same-core](raw/same-core-0.jsonl), where all tests passed with the change in, with 5,000,000 random cases in every random test that sets no number of its own.
- `contracts/firebreak-door/src/lib.rs:624:28: replace > with >= in covered`: Differs only if the amount is 0, and 0 times the low or the high price is 0. Proof: [same-door-worst-price](raw/same-door-worst-price-0.jsonl), where all tests passed with the change in, with 500 random cases in every random test that sets no number of its own.
- `contracts/firebreak-policy/src/lib.rs:120:26: replace > with >= in valid`: Differs only for a limit of 0. The last line of the same check refuses that too: the band must be at least 1 and at most the limit. Proof: [same-policy](raw/same-policy-0.jsonl), where all tests passed with the change in, with 20,000 random cases in every random test that sets no number of its own.
- `contracts/firebreak-policy/src/evidence.rs:27:51: replace + with *`: Only makes the space for the evidence larger. Just the part that was written is hashed, so the answer stays the same. Proof: [same-policy](raw/same-policy-0.jsonl), where all tests passed with the change in, with 20,000 random cases in every random test that sets no number of its own.
- `contracts/firebreak-policy/src/evidence.rs:27:47: replace + with *`: Only makes the space for the evidence larger. Just the part that was written is hashed, so the answer stays the same. Proof: [same-policy](raw/same-policy-0.jsonl), where all tests passed with the change in, with 20,000 random cases in every random test that sets no number of its own.
- `contracts/firebreak-policy/src/evidence.rs:27:29: replace + with *`: Only makes the space for the evidence larger. Just the part that was written is hashed, so the answer stays the same. Proof: [same-policy](raw/same-policy-0.jsonl), where all tests passed with the change in, with 20,000 random cases in every random test that sets no number of its own.
<!-- table:end -->

Four tests noticed mistakes in the policy engine and the guardian that were missed before (`every_call_of_the_dao_leaves_its_record`, `only_a_listed_pool_and_the_set_engine_are_ready`, `shadow_set_twice_keeps_its_open_incident`, `half_an_answer_of_the_feed_closes_no_incident`). Without them the two rows would say 165 of 171 and 78 of 81.

The JavaScript rows are not counted yet.

- **Generated:** every change the tools make. We took no sample and left no file or change out.
- **Did not compile:** the compiler refused the change, so it says nothing about the tests.
- **Noticed:** at least one test failed. The raw results name it.
- **Hung:** the change made something run forever, and the time limit ended it. A person would see that, but no test said what was wrong, so it doesn't count as noticed.
- **Missed:** all tests passed. These are holes in our tests.
- **Same:** all tests passed, and none can fail, because the changed code gives the same answers. Each one has its reason in [`same.json`](same.json), and a run that asked the right and the changed code the same questions, up to millions of them, without finding a difference (the files `raw/same-*`). They still count against us in the score.
- **Not in this build:** the current lock is the earlier one with the worst-price rule added, from the same file. The tool also changes the lines that a build leaves out, and no test of that build can see them. They count in the build that has them, and the check fails if one of them is in no build that we counted.
- **Score:** noticed, out of all changes that were compiled.

The two locks are the same file built in two ways, so most of their mistakes are the same ones. These counts are also apart from the mistakes that we planted **by hand** ([`scripts/mutants`](../../scripts/mutants), [the list](../../scripts/mutants/README.md)). Those were chosen because of the harm they would do. Don't add the two up.

## Do it again

```
node scripts/planted-bugs/count.ts check
```

This adds up the raw results again, one line for each mistake in [`raw/`](raw), and fails if this page or [`results.json`](results.json) says anything else, or if the code has changed since. It says at which commit each contract was counted and which commit you have. Only comments and the choice of the default build may differ, and every test that noticed a mistake must still be there. It needs Node 24 and git. `node --test scripts/planted-bugs/count.test.ts` shows that a real change is refused.

To plant the mistakes again yourself, for example in the switch, with cargo-mutants 27.1.0 and cargo-nextest 0.9.154:

```
cargo mutants -p firebreak-switch --test-tool nextest -C=--locked
```

For the current lock, use `-p firebreak-door`, and for the earlier lock, without the worst-price rule, `-p firebreak-door --no-default-features`. It takes hours on one machine. The workflows [`planted-bugs`](../../.github/workflows/evidence-planted-bugs.yml) and [`planted-bugs-js`](../../.github/workflows/evidence-planted-bugs-js.yml) split it up.
