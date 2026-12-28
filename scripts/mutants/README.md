# Breaking the contracts on purpose

Passing tests only mean something if they fail when the code is wrong. So we put real mistakes into the contracts, one at a time, and check whether a test notices. A mistake that no test notices has "survived". It is either harmless or a missing test, and every one is named on this page.

| Contract | Mistakes | Caught | Survived | Didn't compile | Timed out | To repeat |
|---|---|---|---|---|---|---|
| The rule (firebreak-core) | 23 | 23 | 0 | 0 | 0 | 0 |
| The guardian | 15 | 15 | 0 | 0 | 0 | 0 |
| The policy engine | 16 | 16 | 0 | 0 | 0 | 0 |
| The lock | 61 | 0 | 0 | 0 | 0 | 61 |
| The switch | 39 | 0 | 0 | 0 | 0 | 39 |

Run from 2026-12-24T01:31Z to 2026-12-24T01:35Z (UTC), on commit `aaf1fa2`, plus the tests we added for the mistakes nobody noticed at first. The raw results on the final contract code are in `scripts/mutants/results.jsonl`; the first core run was on an earlier round and is not in there.

The table counts a result only on the code as it is now. [The run of 27 December](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52168311204) caught all 61 mistakes in the lock and all 39 in the switch. The lock's code has changed since, and the switch is tested with it, so these are being repeated.

We picked the 154 mistakes by hand. The counts say how the tests do on these. They are not a coverage figure. A mistake that doesn't compile or times out doesn't count as caught. The named test is the first one that failed; others may fail too.

Before any result counts, the unbroken code has to pass and a known mistake has to be caught. A mistake that gets past the native tests also has to get past the same tests on the built WASMs. Run it with `node scripts/mutants/run.ts`: it works on a copy and never changes the repo's contracts. The parts of the lock and of the switch run on GitHub's machines, with [this workflow](../../.github/workflows/mutants.yml). `scripts/mutants/list.ts` has every mistake: the line, what we put there, the harm, and why a test missed it at first. `results.jsonl` has the test that noticed it. The script writes this page. [Everything as one table](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/scripts/mutants/README.md#the-rule-firebreak-core), as of 28 December 2026.

## Nobody noticed at first

17 of the 154 got past the tests we had when they were first tried. Each showed a missing test, a line that nothing needs, or both.

- **C03.** A price dated up to an hour in the future counts as fresh.
- **C06.** With exactly the required history the stop stays off for one more round.
- **C08.** A reference at exactly the allowed distance stops the pool.
- **C11.** Only the last reference is asked about the median, so one bad reference can replace a good baseline.
- **C14.** A price exactly on the edge of the recovery band keeps an honest pool shut.
- **C16.** One good print sent several times counts as several good prints.
- **C17.** The good prints that reopen the pool may be hours old.
- **G08.** A pool that left and came back still carries a hold from before, so the lane can lift a freeze someone else made in between.
- **G09.** A hold survives the pool moving behind a status-admin.
- **G11.** Lifting a freeze also lifts a stricter status that Blend itself set since then.
- **P02.** Shadow mode freezes the pool whenever the guardian lets it.
- **P12.** Replacing an Active policy keeps it Active, without the checks that going Active needs.
- **D09.** The asset of a flash loan that stays as a debt is not judged.
- **D37.** A borrower may end up with an asset that nobody judged.
- **D46.** A flash loan beside an auction goes unseen.
- **S33.** Anybody can send requests past the door.
- **S35.** Anybody can ask for a flash loan past the door.

## Not caught

None in the last run of each.
