# Ten simulated users: the rules of the run

Written before the runs that count. [docs/TEN-USERS.md](../../docs/TEN-USERS.md) says what came out.

**The question of a pool owner:** if ten people use this at the same time for hours, does everybody get the right answer, and does everybody get their money back?

These are simulated users. We run all ten. This is a test, not proof that anybody wants this.

## What runs

- Stellar's test network. New wallets for every run, paid by the network's faucet. No key of ours, no real money.
- Two pools with the same settings, opened with the calls of [scripts/new-pool.ts](../../scripts/new-pool.ts): the **locked** one has the price door, the **open** one doesn't. The loan rules are the ones of XLM and USDC in [examples/new-pool.json](../../examples/new-pool.json). The money is XLM and a test token, sEURC, which has the rules of the USDC. The price rule is the same for both: 7.5%, and a second price that is at most ten minutes old.
- The door is version 2, the file with the SHA-256 `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. **What is different from version 1:** a request that only brings something (deposit, collateral, repayment, the end of one's own liquidation) meets no price check. So somebody whose loan is being liquidated while a price is refused can add collateral or pay back a part, and end it. Version 1 let them do that only by paying back everything.
- Two runs of 240 rounds, side by side, each with its own pools and its own seed. A round is about 60 seconds.
  - `history`: `require_ref` is off, as our scripts set it. A price has to fit the feed's own last 19 rounds and the second source.
  - `second-source`: `require_ref` is on. A jump passes as soon as the second source agrees. So this pool should stop fewer honest people and pay more when both sources are wrong.
- Before that `short` runs of 50 rounds, to see that the program works, one with each setting. Their logs are published too, but they are not in the counts of the two long ones.
- `history-2` and `second-source-2` repeat the two long runs with new seeds, after we had corrected a mistake of ours that stopped both of them again and again (see the table at the end). The rules are the same. All four are published and counted.

## Where chance comes from

Every choice (who acts, what they want, how much, when a price is wrong, by how much, for how long, which rounds are a rush) comes from one seed: the hash of a ledger of the test network. [run.json](run.json) names that ledger in a commit that is older than the ledger. We can't know its hash, so we can't pick a nice run. Each number is the SHA-256 of the seed and a label such as `7/2/lender 1/life/part`, so it does not depend on how fast the network is. How many turns fit into a round does depend on that.

What does not come from the seed: which kinds of episodes there are, how many of each, and that the longest one comes last.

## The ten

| Name | Habit |
| --- | --- |
| lender 1, lender 2 | come and go with parts of 100,000 sEURC and 10,000 XLM, at the pool or through the door |
| careful 1, careful 2 | XLM as collateral, borrow a part of what they could, pay back, change things |
| careful 3 | the other way round: sEURC as collateral, borrows XLM |
| limit | borrows every unit the rules allow, sometimes a few units more |
| small parts | pays back in small parts and takes the collateral out in step |
| flash loans | repaid in the same list, repaid in part, not repaid, or larger than the pool |
| all in one | collateral in, loan out, loan back, collateral back, in one list |
| attacker | asleep until the pool's price is wrong. Then asks for as much as that price would give, through the door, past it and with flash loans, and starts liquidations of other people's loans. Gives everything back after each episode, once it is counted, except after the last one |

Some of them ask for too much, or go past the door, on purpose. In every turn each one acts with a chance of one half, the attacker always when awake. Nobody takes over a liquidation, because in the time these last it would cost them money.

They act far more often than real people. So the ceilings are set by what they do, not by the size of the pool: 30,000 XLM and 10,000 sEURC an hour. The XLM ceiling is about as large as the XLM in the pool, so it protects little there. Every ten rounds the owner looks: with right prices and 80% of a ceiling used up, the owner raises it to what is used plus the normal ceiling, and puts it back later.

## The prices

Four real price series from this repository, from 4 December 2026, 12:20 UTC, one real round of five minutes per round of ours: XLM and EURC, each from Reflector's feed of trades on Stellar (source A, which the pools read) and from its feed of exchanges (source B). XLM's real fast fall that evening, from 0.1095 to 0.0995 dollars in 35 minutes, is in the middle.

On top of it, at random moments, in both runs:

| Episode | Times | Rounds each | What |
| --- | --- | --- | --- |
| one source | 7 | 2 to 6 | one asset at one source is 0.1 to 100 times the real price |
| both sources | 3 | 2 to 6 | the same at both |
| liquidation | 2 | 7 | XLM at source A falls to 0.5 to 0.8 of the real price, and the attacker starts liquidations |
| everybody leaves | 1 | 6 | XLM is wrong at source A, and in the third round the nine others try to leave |
| silent | 2 | 14 | once source B, once source A writes nothing. A price counts for ten minutes |
| both sources, long | 1, the last | 14 to 16 | XLM is 10, 30 or 100 times the real price at both. **Our known weak spot: only the ceiling is left** |

## The second program

[scripts/ten-users-model.ts](../../scripts/ten-users-model.ts) knows Blend's rules and the door's rules, written from Blend's source and [docs/DOOR.md](../../docs/DOOR.md). It never asks the network what a call would do. It keeps its own books of both pools and all wallets, in the smallest unit.

1. **Before** a call is sent, it writes "goes through" or "refused, because ..." into the log. The same answer is in the last three digits of the highest fee that the transaction offers. The sender signs that, so anybody can check on the ledger what we expected before.
2. **Afterwards** the ledger decides. The model goes through everything that landed, in the exact order of the ledger, and answers again. If only the first answer was wrong, something else came in between: that is the order, not a mistake. If the second one is wrong as well, it is a **disagreement**. Then the books follow the ledger.
3. Every five rounds all books are compared with the ledger, unit by unit.

## The rush

In 34 rounds, drawn from the ones before the last episode in which the prices should be right, all ten ask for a small loan in the same moment: 100 to 150 XLM in, 3 to 5 sEURC out. Once at the locked pool and once at the open one, in an order drawn by lot. Here they act like ordinary wallets: ask a node what the call will cost, sign, send. Whoever doesn't get the loan asks again, at most five times. We count who is through at the first try, how many ledgers pass until all are, why the others failed, and the fees.

## Everybody leaves

Once in the middle of a false price, and at the end. At the end the attacker first keeps what they have, so that it shows who is stuck without them. Then the attacker pays back too.

## What counts as a failure

Of the door or the pool:

1. A call goes through that these rules refuse, or the other way round, and the model is right.
2. A loan is paid while exactly one source is wrong by more than the 7.5% of the price rule.
3. In any 60 minutes more leaves than the highest ceiling that was in force.
4. After the last call somebody can't get out, although the attacker has paid back.
5. A coin is missing or too many: wallets, pools and fees at the end are not what was there at the start.
6. At the false price somebody without a debt, or who pays back everything, can't leave for another reason than that the pool's money is lent out.

Of our test: a disagreement whose cause is the model, books that differ, a run that stops early. We list each one with its cause.

Expected, and counted as a loss, not hidden: what is paid while both sources are wrong; honest loans refused because of a price, false or real; honest loans refused because of the ceiling; time and fees that the door costs in the rush.

## What we publish

Every run with its whole log, also a bad or a disturbed one. If the network or a job gets in the way we say so, and a repeated run gets a new ledger as its seed and a new line here. `node scripts/ten-users.ts count` goes through the saved logs again and prints every number. It needs no network.

## Runs

| Run | Seed ledger | Committed | What came of it |
| --- | --- | --- | --- |
| short, first start | 6476290 | 27 December 2026, before the ledger closed | Stopped before it opened a pool or sent anything: the seed drew episodes that need 44 rounds, and the run had 42. [Job](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52169928785). It has 50 rounds now, which is enough for every seed |
| short | 6476487 | 27 December 2026, before the ledger closed | Finished. 2,600 calls, all books equal, nobody left inside. 5 disagreements, all of them our mistake: in rounds 8 to 14 the attacker started liquidations without naming the debts and the collateral. Blend refused with error 1221, and the model didn't know that rule. Both know it since then, so the liquidation scene is played for the first time in `short-2` |
| short-2 | 6476921 | 27 December 2026, before the ledger closed | Finished. 2,424 calls, no disagreement, all books equal, nobody left inside. 6 liquidations started at a false price, and all 6 borrowers ended them with more collateral or a part of the debt. With both sources wrong the pool paid $2,162 at real prices |
| history | 6477653 | 27 December 2026, before the ledger closed | Finished. 9,180 calls, no disagreement, all books equal, nobody left inside. Our program stood still 8 times for 335 to 340 seconds: when the owner changed both ceilings at once, it sent two transactions with the same number, and one was lost |
| second-source | 6477654 | 27 December 2026, before the ledger closed | Finished. 9,186 calls, no disagreement, all books equal, nobody left inside. The same mistake stopped it 10 times for 325 to 335 seconds |
| history-2 | 6480827 | 28 December 2026, before the ledger closed | Finished. 10,559 calls, no disagreement, all books equal, nobody left inside, no pause |
| second-source-2 | 6480828 | 28 December 2026, before the ledger closed | Finished. 9,989 calls, no disagreement, all books equal, nobody left inside, no pause. In two rushes 17 of 20 loans never went through, because the ceiling was used up |

Before these rules, on 27 December, we tried the program on the test network from our own computer, with six calm rounds and one rush, to get it to work. That is in no count.
