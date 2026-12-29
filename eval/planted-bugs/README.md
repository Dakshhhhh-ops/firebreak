# Mistakes that two tools planted in our code

Tests that pass say little until you know that they fail when the code is wrong. So two free tools, [cargo-mutants](https://mutants.rs) and [Stryker](https://stryker-mutator.io), change our code in every way they know: a `<` becomes a `<=`, a function answers nothing, a condition is always true. One change at a time, then all tests run. This page counts what happened, with nothing left out: no sample, no change skipped.

<!-- table:start -->
| | Generated | Did not compile | Noticed | Hung | Missed | Same | Not in this build | Score |
|---|---|---|---|---|---|---|---|---|
| The switch | 59 | 16 | 43 | 0 | 0 | 0 | 0 | **43 of 43** (100.0%) |
| The rule and its math | 143 | 3 | 137 | 0 | 3 | 0 | 0 | **137 of 140** (97.8%) |
| All of these | 202 | 19 | 180 | 0 | 3 | 0 | 0 | **180 of 183** (98.3%) |

<!-- table:end -->

- **Generated:** every change the tools make. We took no sample and left no file or change out.
- **Did not compile:** the compiler refused the change, so it says nothing about the tests.
- **Noticed:** at least one test failed. The raw results name it.
- **Hung:** the change made something run forever, and the time limit ended it. A person would see that, but no test said what was wrong, so it doesn't count as noticed.
- **Missed:** all tests passed. These are holes in our tests.
- **Same:** all tests passed, and none can fail, because the changed code gives the same answers. Each one has its reason in [`same.json`](same.json), and a run that asked the right and the changed code the same questions, up to millions of them, without finding a difference (the files `raw/same-*`). They still count against us in the score.
- **Not in this build:** the lock is built with and without the worst-price rule. The tool also changes the lines that a build leaves out, and no test of that build can see them. They count in the build that has them, and the check fails if one of them is in no build that we counted.
- **Score:** noticed, out of all changes that were compiled.

The lock's rows are the same file built in different ways, so most of their mistakes are the same ones. These counts are also apart from the mistakes that we planted **by hand** ([`scripts/mutants`](../../scripts/mutants), [the list](../../docs/MUTANTS.md)). Those were chosen because of the harm they would do. Don't add the two up.

## Lines and branches that the tests reach

Measured with [cargo-llvm-cov](https://github.com/taiki-e/cargo-llvm-cov). A line that runs isn't a line that is checked, so this says less than the table above. The files in [`coverage/`](coverage) name every place that no test reaches.

<!-- coverage:start -->
<!-- coverage:end -->

## Do it again

```
node scripts/planted-bugs/count.ts check
```

This adds up the raw results again, one line for each mistake in [`raw/`](raw), and fails if this page or [`results.json`](results.json) says anything else, or if the code has changed since. It says at which commit each contract was counted and which commit you have. Only comments and the choice of the default build may differ, and every test that noticed a mistake must still be there. It needs Node 24 and git. `node --test scripts/planted-bugs/count.test.ts` shows that a real change is refused.

To plant the mistakes again yourself, for example in the switch, with cargo-mutants 27.1.0 and cargo-nextest 0.9.154:

```
cargo mutants -p firebreak-switch --test-tool nextest -C=--locked
```

For the lock, use `-p firebreak-door`, and for the first lock, without the worst-price rule, `-p firebreak-door --no-default-features`. It takes hours on one machine. The workflows [`planted-bugs`](../../.github/workflows/planted-bugs.yml) and [`planted-bugs-js`](../../.github/workflows/planted-bugs-js.yml) split it up.
