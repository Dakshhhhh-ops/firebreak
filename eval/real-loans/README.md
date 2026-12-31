# Ten days of real loans, judged

**912 real loans: the price check would have passed 874. The other 38 it could not judge, and the lock would refuse those.**

This is our own recomputation from public on-chain data, and the teams behind these pools had no part in it. One command gives every result on this page, offline and with nothing to install (Node 22.18 or newer):

```sh
node eval/real-loans/recompute.ts
```

It prints the main ones and writes all of them to `results.json`.

`liquidations.csv` lists the 26 liquidations that somebody took over in these pools in the same ten days, each with its transaction. [The lock's page](../../docs/DOOR.md#when-a-price-really-crashes) uses it.

These are all 141 loans and 771 flash loans (borrowed and normally paid back inside one transaction) that three mainnet lending pools gave from 17 to 27 December 2026. We recorded six more pools, and they gave none: Fixed V2, YieldBlox V2, Orbit, Forex, Etherfuse and Spectra PTs. We asked what our frozen rule would have said to each loan, using only prices that were on-chain before the loan's own ledger. The rule refuses when the newest price is more than 7.5% from the median of the 19 before it. `verdicts.csv` has every loan with its hash, prices, answer and reason.

| Pool | Borrowed | Loans | Allowed | Refused | Can't be judged |
|---|---|---|---|---|---|
| Fixed v2.1 | XLM | 438 | 438 | 0 | 0 |
| | USDC | 340 | 340 | 0 | 0 |
| | EURC | 16 | 16 | 0 | 0 |
| BLNT Fixed | USDC | 31 | 31 | 0 | 0 |
| | EURC | 11 | 11 | 0 | 0 |
| | XLM | 6 | 6 | 0 | 0 |
| YieldBlent | USDT0 | 21 | 11 | 0 | 10 |
| | AQUA | 16 | 15 | 0 | 1 |
| | SolvBTC | 15 | 4 | 0 | 11 |
| | USDC | 15 | 0 | 0 | 15 |
| | USTRY | 2 | 1 | 0 | 1 |
| | PYUSD | 1 | 1 | 0 | 0 |

All 38 have one reason. The contract that YieldBlent asks for prices always answers 1 for USDC, with no feed behind it, so there is nothing to check. The other assets in those loans were fine.

Nothing was refused, so there is no false alarm to explain. But no loan met a strange price either: the largest distance from a median was 2.33%.

Our emergency stop ends new loans in the whole pool when one asset trips, so we also judged every asset that has a feed at every price round, about 3,000 per feed. On Fixed v2.1 and BLNT Fixed nothing tripped. On YieldBlent, USDGLO (a dollar token) tripped in 14 rounds on 22 December, from 10:15 to 12:00 UTC. The feed had it going from 1.00 to 1.22 and back, and we don't know why. The last six trips were false alarms: the price was back, but the median had moved. The pool's admin had [frozen the pool](https://stellar.expert/explorer/public/tx/332bd90d04289428ecda194d76153b38c5aa1350cface6983cec36ad2905839f) the evening before, so no loan was affected.

760 of the 771 flash loans were fully paid back in the same transaction. The other 11 left 37 XLM of debt in all.

## Who borrowed, and through what

At the two pools that lend today, Fixed v2.1 and BLNT Fixed, it was 842 loans to 45 accounts. **Most of them are programs that borrow and pay back at once:** 742 of the 842 were paid back inside the same transaction, and 100 stayed open.

If these pools had the lock, everybody who borrows would have to call the lock instead of the pool. 787 loans came through 17 other contracts, and each of those, or a contract it calls, would need the change. The other 55 went straight to the pool, from 16 accounts. We can't see which app or script prepared those, so we don't know how many programs that is.

[`callers.csv`](callers.csv) has every loan with its transaction. Borrowers and contracts are numbered in the order they first appear. `node eval/real-loans/callers.ts` counts them.

## A limit per hour

This idea looks at no price. Only a set share of what lenders have in an asset may leave a pool in an hour. We count new debt still owed when the transaction ends, and collateral withdrawn by somebody who still owes: 264 real requests. We counted them twice: once for any 60 minutes, and once as our lock does it, the contract that has this limit built in. The lock refuses more.

| Limit | Counted | Refused, of 264 | Fixed v2.1, of 139 | BLNT Fixed, of 31 | YieldBlent, of 94 |
|---|---|---|---|---|---|
| 2% | as the lock does it | 52 | 4 | 5 | 43 |
| | any 60 minutes | 50 | 3 | 5 | 42 |
| 5% | as the lock does it | 45 | 1 | 4 | 40 |
| | any 60 minutes | 42 | 1 | 5 | 36 |
| 10% | as the lock does it | 41 | 1 | 1 | 39 |
| | any 60 minutes | 36 | 1 | 3 | 32 |

The difference comes from one thing: the lock's limit is a fixed number of tokens that the owner sets. Here that is the share of what lenders had when the ten days began. USDGLO on YieldBlent had 4 tokens in it then, so 23 withdrawals of it are refused at 5%. An owner has to raise the limit when an asset grows. The lock also counts the clock hour and the whole one before it, so a request weighs for one to two hours. That changed nothing here.

[The rehearsal](../../docs/REHEARSAL.md) refuses five at BLNT Fixed at 5%, and this table four, because it takes 5% of the deposits of 28 December and not of 17 December: EURC deposits fell from 114,778 to 73,993 in between, so the limit fell from 5,739 to 3,700 EURC an hour, and a loan of 2,348 EURC one minute after one of 2,654 no longer fits. With the 17 December numbers the real contract refuses the same loans as this table.

The lock has one rule for people who are leaving. Whoever pays back 30% of every debt may withdraw 30% of the collateral, and only what goes beyond that counts. We made this rule after seeing these loans, so this is no independent test of it. It changed no refusal either. One account was paying back in 19 of the lock's 45, but it owed two assets and paid back one. The debt paid back least decides, because weighing one debt against another needs a price, and this limit must hold when a price is wrong.

On 24 December at 22:02 UTC an account that already owed 12.3 million USDC [borrowed 11 million more](https://stellar.expert/explorer/public/tx/dcd0fb3e4d1149fc71504485b9254c38ad7ddef41214ee559de331b3c06620da), 40.9% of the USDC in Fixed v2.1. That is the one refusal there. At 5% it would have needed 9 separate hours, and at the lock 17 slices two hours apart. Without it, no hour on this pool was above 4.21%.

On the two pools above $100,000, 836 of 842 loans pass at 5% (99.3%). Leave out the flash loans that came back and it is 96 of 102 (94.1%), at the lock 97 (95.1%). These 102 are the 100 loans that stayed open and two that came back but took collateral out. On YieldBlent, a pool of $37,577, 34 of the 36 refusals are people withdrawing collateral, 14 of them while paying back debt. So a limit like this can keep people from leaving. No pool booked a bad debt in these days, and no price we could judge was off when these requests came. Count the refusals as the cost to honest users.

## The same limit in February

On 22 February 2026 an attacker pushed up a collateral price and borrowed $10,871,338 from YieldBlox in three loans. A 5% limit lends the first, 14,000 USDC (0.19% of what lenders had in USDC). It refuses the other two, 1,000,197 USDC (13.36%) and 61,249,278 XLM (52.82%). Counted as the lock does it, the answer is the same.

An attacker who knows the limit asks for less at a time and gets up to 374,416 USDC and 5,798,063 XLM an hour. That is $1,307,527, or 12% of what the three loans came to ($523,011 at 2%, $2,615,054 at 10%). The feed was wrong for 10 minutes. Whoever keeps it wrong longer gets the same again every hour, at the lock every two hours. The pool's other assets each had their own 5%, and we did not read how large those were.

## How it was done

- Prices are every round of the two Reflector feeds these pools read, from the feeds' own transactions. The rule is the site's `decide.ts`. The test compares both with what our Rust recorder stored, more than 6,000 answers on each feed. All are the same, including the 14 trips.
- Fixed v2.1 is judged with the policies our recorder watches it with. There XLM is refused when a second feed is more than 6.9% away, and can't be judged without a fresh one. Everything else gets the frozen numbers in `../thresholds.json`.
- We judged the borrowed asset and everything the borrower held as collateral before, during or after the transaction. One refused asset refuses the loan. For 773 loans the borrowed asset was the only one.
- What each pool and borrower had is walked back from `state.json` through the saved events. `rebuild.ts` stops if one total or position that a loan transaction wrote is different.
- February's pool sizes come from the public copy of Stellar's ledgers.

## Limits

- Ten quiet days on three pools. Fixed v2.1 holds $108,099,767, BLNT Fixed $534,439 and YieldBlent $37,577. One account has most of the debt on Fixed v2.1.
- Also judging what the borrower already owed gives 50 loans that can't be judged, and still none refused. Counting prices from the loan's own ledger changes nothing.
- A refused person would try again or split the loan. We count each request once, as it happened.
- If flash loans that came back count too, 5% refuses 58 of 1,042 requests.
- None of the nine pools uses Firebreak. Borrowers' addresses are left out. The raw records are too large for this repo.

## The public log of new loans

A program judges every new loan at Fixed v2.1 and BLNT Fixed with the same price rule, about every hour, and writes each answer on the branch [`mainnet-log`](https://github.com/Dakshhhhh-ops/firebreak/tree/mainnet-log).

**What it does not show:**

- **It protects nobody.** The two pools don't use the lock, and their teams have no part in this. The program only reads, and sends nothing.
- **Each loan is judged after it happened,** from the prices that were on-chain before the loan's own ledger. The lock would answer inside the loan's transaction.
- **It asks the price rule alone.** The lock also has a ceiling for each hour, and that isn't counted. [Above](#a-limit-per-hour) is what a ceiling would have refused in ten days.
- **Quiet hours prove only that honest loans pass.** They don't show that an attack is stopped.
- **"Couldn't be judged" means that the lock would refuse.** It is no good news for the borrower.
- It looks at every asset of the pool, the lock only at those of the borrower. So one bad price refuses more loans here than at the lock.
- We read which feed each pool uses on 27 December 2026. If a pool's owners change that, the log doesn't notice. A loan in an asset that is new to the pool can't be judged.

It is not the live test on the branch `live-log`. That one counts the false alarms of our older emergency stop, price by price, and judges no loans.

**One round.** It reads the public events of both pools and both price feeds from two public servers and puts the answers together, so what one server leaves out comes from the other. It starts two hours before the end of the last round. A loan that is in the log already, by the number the network gave its event, is not written again. If only one server answers and prices are missing in its answer, the round counts as failed. If no price is missing it counts, and the log says how many such rounds there were.

**Failed rounds and gaps.** A failed round is written down with its reason, and the next one reads the same time again. The servers keep about 7 days. What nobody read by then stays in the list of gaps.

**Live or read back.** A loan judged within 70 minutes is `live`. All others are `read back`, like the first week. The rule and the prices are the same for both, but the log never adds the two up. It also keeps loans that were paid back in the same transaction apart from those that stayed open.

**When it runs.** On GitHub's machines ([`evidence-mainnet-log.yml`](../../.github/workflows/evidence-mainnet-log.yml)), at every full hour. GitHub's timer skips many runs, so a job stays for 5.5 hours and the next one waits behind it. If none waits, there is a pause, and those loans are read back later. After 12 January 2027 a job makes one round and ends, so the pauses get longer.

**A refused loan is published like any other,** with its transaction. We name no borrowers.

Two commands for anybody, without a key and with nothing to install:

```sh
node eval/real-loans/log.ts count      # counts the log again, line by line
node eval/real-loans/log.ts check 50   # judges the last 50 loans again from mainnet, and looks for loans that the log leaves out
```

`check` ends with an error if anything differs. It uses the same program as the log, so it finds a changed, invented or missing line, but not a mistake in the rule itself. For that there is the comparison with the Rust recorder [below](#the-other-commands).

## The other commands

```sh
node --test eval/real-loans/real-loans.test.ts  # offline, nothing to install: also checks the figures on this page
node --test eval/real-loans/log.test.ts         # offline: the public log, on made-up events
node eval/real-loans/live.ts --hours 24         # judges the new loans of the last hours once, without the log
node eval/real-loans/rebuild.ts <raw folder>    # raw records to requests.jsonl and supply-at-start.json, after npm ci in packages/web
node eval/real-loans/callers.ts <raw folder>    # raw records to callers.csv, after npm ci in packages/census
```

To add newer days, follow the steps at the top of `fetch-state.ts`.
