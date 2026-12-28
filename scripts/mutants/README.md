# Breaking the contracts on purpose

Passing tests only mean something if they fail when the code is wrong. So we put real mistakes into the contracts, one at a time, and check whether a test notices. A mistake that no test notices has "survived". It is either harmless or a missing test, and every one is named on this page.

| Contract | Mistakes | Caught | Survived | Didn't compile | Timed out | Not run yet |
|---|---|---|---|---|---|---|
| The rule (firebreak-core) | 23 | 23 | 0 | 0 | 0 | 0 |
| The guardian | 15 | 15 | 0 | 0 | 0 | 0 |
| The policy engine | 16 | 16 | 0 | 0 | 0 | 0 |
| The lock | 61 | 0 | 0 | 0 | 0 | 61 |
| The switch | 39 | 0 | 0 | 0 | 0 | 39 |

Run from 2026-12-24T01:31Z to 2026-12-24T01:35Z (UTC), on commit `aaf1fa2`, plus the tests we added for the mistakes nobody noticed at first. The raw results on the final contract code are in `scripts/mutants/results.jsonl`; the first core run was on an earlier round and is not in there.

The mistakes in the lock and in the switch have to be put into version 2 of the lock and into the present switch. Results from the versions before don't count here.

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

| Id | What goes wrong | Result |
|---|---|---|
| D01 | After one request the pool stays open for everybody. | not run on this code yet |
| D02 | The pool may use a price that nobody judged. | not run on this code yet |
| D03 | A gap of exactly the allowed size is refused. | not run on this code yet |
| D04 | One feed alone is enough, so a bad price that is held for 50 minutes gets through. | not run on this code yet |
| D05 | When a required second source is silent, the refusal names the wrong reason. | not run on this code yet |
| D06 | What the borrower already holds or owes is not judged. | not run on this code yet |
| D07 | Collateral that a request brings is not judged. | not run on this code yet |
| D08 | The asset that is borrowed is not judged. | not run on this code yet |
| D09 | The asset of a flash loan that stays as a debt is not judged. | not run on this code yet |
| D10 | The collateral that an auction brings is not judged. | not run on this code yet |
| D11 | A loan passes on an old price or on too little history. | not run on this code yet |
| D12 | An abnormal price is reported as one that could not be judged. | not run on this code yet |
| D13 | A bad price also stops people who end without debt. | not run on this code yet |
| D14 | A refusal leaves no record on the ledger. | not run on this code yet |
| D15 | What left in the hour before is forgotten, so twice the limit per hour can leave within 60 minutes. | not run on this code yet |
| D16 | The hours never roll on, so a limit that was used up stays used up for about a day. | not run on this code yet |
| D17 | New debt does not count against the limit per hour. | not run on this code yet |
| D18 | Collateral taken out does not count against the limit per hour. | not run on this code yet |
| D19 | The rules for people in debt also bind those who end without one, so a liquidator who pays everything back and takes the collateral is refused. | not run on this code yet |
| D20 | A loan or a withdrawal can hide behind an auction in the same request. | not run on this code yet |
| D21 | A debt taken over from an auction does not count, so with two false sources any debt moves onto worthless collateral at once. Our first version had this hole, and our own attack found it. | not run on this code yet |
| D22 | A request that uses up exactly the limit is refused. | not run on this code yet |
| D23 | Giving the pool back leaves it closed. | not run on this code yet |
| D24 | After giving the pool back, the door still acts as if it were in charge. | not run on this code yet |
| D25 | Giving the pool back only offers the role, although the new admin signed too. | not run on this code yet |
| D26 | Installing again leaves an old offer open, so somebody can take over a closed pool later. | not run on this code yet |
| D27 | A pool that is already closed can be installed, and the number to go back to is lost. | not run on this code yet |
| D28 | Changing the number opens the pool for everybody. | not run on this code yet |
| D29 | The new number of the owner is forgotten. | not run on this code yet |
| D30 | Anybody can use the functions of the owner. | not run on this code yet |
| D31 | The borrower signs only the call to the pool, so that signature also works outside the door. | not run on this code yet |
| D32 | The payer signs only the call to the pool, so that signature also works outside the door. | not run on this code yet |
| D33 | The owner can set a rule that never lets anything pass, because the asset has no second source. | not run on this code yet |
| D34 | Decimals are not converted, so a true price looks wrong. | not run on this code yet |
| D35 | A door that is not in charge fails without saying why. | not run on this code yet |
| D36 | An asset without a rule passes. | not run on this code yet |
| D37 | A borrower may end up with an asset that nobody judged. | not run on this code yet |
| D38 | Amounts are rounded down, so each loan can count up to one smallest unit less than its shares are worth. | not run on this code yet |
| D39 | The debt that shrank most decides, so paying back most of one small debt frees most of the collateral from the limit. | not run on this code yet |
| D40 | What has to stay after a repayment is rounded down, in favour of the borrower. | not run on this code yet |
| D41 | A new debt beside a repaid one is overlooked, so collateral leaves uncounted. | not run on this code yet |
| D42 | The part that is still owed is rounded down, in favour of the borrower. | not run on this code yet |
| D43 | Paying back in step no longer frees collateral from the limit. | not run on this code yet |
| D44 | An amount so large that the math overflows counts as nothing. | not run on this code yet |
| D45 | Collateral taken out beside an auction goes unseen. | not run on this code yet |
| D46 | A flash loan beside an auction goes unseen. | not run on this code yet |
| D47 | A liquidator who pays everything back and takes the collateral in the same request is refused. | not run on this code yet |
| D48 | The limit is checked against this hour only, not together with the hour before. | not run on this code yet |
| D49 | A loan can hide behind a bad debt taken over from the insurance fund. | not run on this code yet |
| D50 | What a bad debt from the insurance fund brings is not judged. | not run on this code yet |
| D51 | If the role was offered to the owner by mistake, the door closes a pool that it has no power over. Our own attack found this one, too. | not run on this code yet |
| D52 | A loan at a false price passes if it comes with a deposit. | not run on this code yet |
| D53 | A flash loan at a false price passes. | not run on this code yet |
| D54 | A loan counts as something that is brought in, so it passes at any price. | not run on this code yet |
| D55 | Collateral taken out counts as something that is brought in, so it leaves at any price. | not run on this code yet |
| D56 | A debt can be taken over from an auction at any price. | not run on this code yet |
| D57 | While one source is wrong, a borrower can't end a liquidation, until the collateral is gone. An earlier version of the door did that. | not run on this code yet |
| D58 | While a price is refused, a borrower can't end a liquidation by paying back. | not run on this code yet |
| D59 | While a price is refused, a borrower can't end a liquidation with more collateral. | not run on this code yet |
| D60 | While a price is refused, a list with a plain deposit in it needs more than the pool itself asks. | not run on this code yet |
| D61 | An owner whose engine has failed looks for a missing rule. | not run on this code yet |
| S01 | The door closes and the pool stays open, so anybody can borrow straight at the pool. | not run on this code yet |
| S02 | A pool that its owners froze rests on ice, where Blend's own rule can open it. | not run on this code yet |
| S03 | When Blend refuses to close the pool, the door leaves it open and says nothing. | not run on this code yet |
| S04 | When Blend refuses to open a frozen pool, its owners get it back frozen, and nobody can deposit. | not run on this code yet |
| S05 | While many of those who insure the pool want to leave, its owners can't take it back from the door. | not run on this code yet |
| S06 | A pool whose owners leave the status to Blend's own rule lends nothing any more. | not run on this code yet |
| S07 | The closed pool can rest at status 0, where anybody can borrow. | not run on this code yet |
| S08 | A switch can be deployed with any status for the closed pool, also an open one. | not run on this code yet |
| S09 | Anybody can replace the offer that the owners made. | not run on this code yet |
| S10 | Owners who sign the hand-over at somebody else's switch lose their status admin. | not run on this code yet |
| S11 | A pool that its owners froze opens with the first request through the door. | not run on this code yet |
| S12 | The first request through the door opens a pool that its owners never opened. | not run on this code yet |
| S13 | A pool that Blend's own rule governs is held open from now on. | not run on this code yet |
| S14 | When a successor hands the pool to a door, the former owners stay in command of it. | not run on this code yet |
| S15 | Anybody can take the status admin, and with it the pool. | not run on this code yet |
| S16 | Former owners can still choose where the pool rests, until the successor's door is in charge. | not run on this code yet |
| S17 | While the door is in charge, the owners can't choose where the pool rests. | not run on this code yet |
| S18 | Anybody can choose where the pool rests. | not run on this code yet |
| S19 | The owners' choice where the pool rests counts only from the next request on. | not run on this code yet |
| S20 | A call of `close` says that it worked, although no door is in charge and nothing is closed. | not run on this code yet |
| S21 | After Blend's own rule opened the pool, nobody can close it with a call. | not run on this code yet |
| S22 | Anybody can offer the role to themselves and take the pool. | not run on this code yet |
| S23 | The role moves to somebody who has not agreed. | not run on this code yet |
| S24 | A door can close a pool whose status admin it didn't get, and never open it again. | not run on this code yet |
| S25 | Somebody who was offered the status admin before the door came can take it afterwards. | not run on this code yet |
| S26 | The owners get the role back, but not the status admin. | not run on this code yet |
| S27 | Anybody can open the pool with one call. | not run on this code yet |
| S28 | A change of another pool setting is reported as done, and nothing happened. | not run on this code yet |
| S29 | Any other number opens the pool, also one that is meant to keep it closed. | not run on this code yet |
| S30 | Anybody can stop the pool, or lift a stop by its owners. | not run on this code yet |
| S31 | A stop by the owners ends at once. | not run on this code yet |
| S32 | When the owners end their stop, the pool stands open until the next request. | not run on this code yet |
| S33 | Anybody can send requests past the door. | not run on this code yet |
| S34 | After Blend's own rule opened the pool, the door pays a loan at a false price. | not run on this code yet |
| S35 | Anybody can ask for a flash loan past the door. | not run on this code yet |
| S36 | After Blend's own rule opened the pool, the door pays a flash loan at a false price. | not run on this code yet |
| S37 | A change that a status admin can't make is reported as done. | not run on this code yet |
| S38 | Owners who name somebody else's door by mistake give their pool away. | not run on this code yet |
| S39 | If the old door gives the pool straight to a successor's door, the former owners can still choose where it rests. | not run on this code yet |
