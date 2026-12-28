# The lock (called `door` in the code)

One source, two builds on the test network:

| Lock | Build | sha256 of the file | Address, in the pools of the [public log](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log) |
|---|---|---|---|
| **The current lock**, with the [worst-price rule](WORST-PRICE.md) | the default | `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926` | `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B` |
| The earlier lock, without that rule. When both price sources tell the same lie, it pays | `--no-default-features` | `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1` | `CDWJGBDW2GOEYVARZ7Z2MPBU2KE52XAESBU7NRQXU5T4EEB6TV3A6QT6` |

Every pool has a lock of its own, with the same code. `new-pool.ts` and the site put in the first row's.

**A separate, optional product.** It is not part of the emergency stop. The stop never holds back a withdrawal. The lock does: in a pool that uses it, people in debt need this contract to withdraw collateral. It has not been audited, and no mainnet pool uses it.

**What it does, in one sentence:** in a pool with the lock, nobody can borrow, or withdraw collateral while in debt, unless the prices are checked in the same transaction, and no bot has to run for that check. It does not see liquidations ([limits](#limits)).

**For a pool whose owners can only set its status,** like Fixed v2.1, there is [a second small contract](SWITCH.md) that goes in between. New loans then need the lock as well, but collateral can still leave at a false price.

Code: [`contracts/firebreak-door`](../contracts/firebreak-door/src/lib.rs). It works on Blend v2's own pool code, unchanged. What we tried against it, and what held: [DOOR-ATTACKS.md](DOOR-ATTACKS.md).

## How it works

Blend has a setting called `min_collateral`: the least collateral that somebody with a debt may have. Blend checks it after a loan, after a withdrawal of collateral, after taking over a debt from an auction and after the end of a liquidation. It skips the check for anybody who ends without debt.

1. The lock is the pool's admin. It keeps `min_collateral` at the largest possible number. No collateral is ever worth that much, so Blend refuses every request that would need the check.
2. A borrower calls the lock's `submit` or `flash_loan` with the same arguments as Blend's own.
3. The lock checks the price of everything the borrower holds as collateral or debt, and of everything the request asks for. If nothing can leave the pool with the request, no price has to pass: deposits, more collateral, repayments, and the end of one's own liquidation.
4. If the prices pass, or none has to, it sets the owner's normal number, passes the request on, and sets the largest number again. All of this is one transaction. If any part fails, all of it is undone.
5. If a price doesn't pass, the number stays where it is. The lock still offers the request to the pool, because a request that ends without debt works anyway. If the pool refuses it, the lock answers `Refused` with the asset and the reason, and records an event. The transaction itself succeeds, so the record stays on the ledger.

```mermaid
sequenceDiagram
    participant B as Borrower
    participant D as The lock
    participant P as Blend pool
    Note over P: Closed. A loan straight<br/>at the pool fails.
    B->>D: ask for a loan
    Note over D: Do both price sources agree?<br/>Is there room under the ceiling?
    D->>P: lower the number: open
    D->>P: pass the loan on
    P->>B: the money
    D->>P: raise it again: closed
    Note over B,P: One transaction. If any step fails, all of it is undone.
```

Nobody can slip in between steps 3 and 4. Soroban, Stellar's contract system, refuses any call back into a contract that is still running, and both the pool and the lock are. Blend makes its own check before the receiver of a flash loan gets control, so a borrower can't change a price in between either.

| Request | Straight to the pool | Through the lock |
|---|---|---|
| Deposit, repay, withdraw a deposit that isn't collateral | Works | Works |
| Withdraw collateral without a debt, or repay everything and withdraw | Works | Works, at any price |
| Flash loan that is repaid in the same transaction | Works | Works, at any price |
| Borrow, or withdraw collateral while in debt | Refused | Only if the prices pass |
| Flash loan that leaves a debt | Refused | Only if the prices pass |
| Take over a debt from a liquidation and keep it | Refused | Only if the prices pass, and it counts like a loan |
| Take over a debt from a liquidation and repay it at once, owing nothing else | Works | Works, at any price |
| Cancel a liquidation of your own loan while in debt, also together with more collateral or a repayment | Refused | Works, at any price, if the pool then finds the loan covered |
| Cancel it and pay back everything in the same request | Works | Works, at any price |
| **Start a liquidation** | **Works, also at a bad price** | Not needed |

The borrower signs one call: the lock's, with the pool's call and the token transfers inside it. That signature is worth nothing for another amount, another receiver, a second time, or straight at the pool.

## What has to be true of a price

For each asset, in this order:

1. The owner has set a rule and a policy for it. No rule: `NoRule`.
2. The policy engine calls the price normal. This is the same code and the same rule that the emergency stop uses ([SPEC.md](SPEC.md)). A bad price: `Abnormal`. A missing or old price, or too little history: `CannotJudge`. If the engine itself fails: `EngineFailed`.
3. A second, independent source answered in time and agrees. Without one: `NoSecondSource`.
4. The price the pool is about to use is the price that was judged, within a gap that the owner sets. Otherwise: `PoolPriceDiffers`. This matters because a pool can read its price through an adapter that lags one round behind the feed. Then the feed looks normal again while the pool still uses the bad price.

### The patient attacker

The rule compares the newest price with the median (the middle value) of the rounds before it. Somebody who holds a bad price long enough owns the median, and then the history calls the bad price normal. In our test this takes 50 minutes.

So the lock does not trust a feed's own history alone. **It requires a second source.** We looked at the other way, searching the stored rounds for a jump. A feed hands out 20 rounds, which is 100 minutes. After that no jump is left in sight, so it only makes the attacker wait longer. A second source has no such limit: the attacker has to hold a false price on two feeds at once.

The engine refuses a second source that is the same contract as the feed. It can't tell whether two contracts read the same thin market. That is for the owner to find out.

An asset can have up to four second sources, and **one that agrees is enough:** the engine takes the one closest to the feed. So another source keeps the lock working when one goes silent. It also gives an attacker one more to choose from: two are only as good as the weaker one.

`require_ref` in the policy decides what happens after an attack or after a real jump. If it is on, the lock passes as soon as both sources agree. If it is off, the feed's own history has to be normal again too. That takes 50 minutes more, and it also stops honest borrowers after a real jump. In [our test with ten simulated users](TEN-USERS.md#the-four-long-runs), off refused 454 of 3,394 honest loans while both prices were right, and lent $16,771 that nothing covered while both sources lied. On refused 0 of 2,929 and lent $23,175.

## The ceiling

Somebody may move both sources, or climb slowly enough that no rule notices. For that the lock has a limit that looks at no price at all. For each asset the owner sets how many tokens may leave in any 60 minutes, as new debt or as collateral that people withdraw while they stay in debt. A request that ends without debt never counts.

- It counts for the whole pool, so more accounts don't help. It counts each asset apart, so a pool with three assets can lose three limits in an hour.
- It counts the balance of a request. A loan repaid in the same request uses up nothing.
- Collateral that leaves in step with repaid debt uses up nothing (see below).
- A debt taken over from a liquidation and kept counts like a loan. **We found this by attacking our own contract:** at first it didn't count, and with two wrong sources any debt could move onto worthless collateral at once, while the borrower left with the good one. The test `a_debt_taken_over_counts_like_a_loan` runs that attack.
- A liquidator who repays in the same request uses up nothing.
- The count runs per clock hour, and the hour before counts in full. So no 60 minutes see more than the limit, wherever they start. What was used is free again after one to two hours.
- A request above the limit fails with `OverCeiling`. Unlike a refused price, that is not recorded on the ledger.
- A limit of 0 closes an asset to new debt and to everything else that counts.

It is a limit per hour, not "no loss". Over many hours it adds up. It buys time for people.

We also show the loss. On testnet we made both sources lie on purpose. The lock then [paid out 61,249.28 sXLM](https://stellar.expert/explorer/testnet/tx/55112faef1d4f6d0ba111ab5fe905a880d3ea5e3c44a87d7572d05d437efd873) (test tokens, February's third loan divided by 1,000). It [refused the same loan a second time](https://stellar.expert/explorer/testnet/tx/7a451ef813124b10905cc7a6e34a42b1a5f76a83feb09736d3250bc3d8e7440e), because the ceiling there was 100,000 an hour.

### Paying back in step

Somebody who pays back 30% of a loan may take 30% of the collateral out, at any size, and nothing counts. Taking 40% out counts as 10%. The prices still have to pass.

Why this can't be turned against the pool: say 70% of the debt is still owed. Then the lock lets at most 30% of each collateral go uncounted, so at least 70% of each is still there. A position cut to 70% on both sides is covered exactly as well as before, because both sides shrink by the same factor, whatever the prices are. More collateral or less debt than that can only be better, because no price is below zero. So this holds at true prices and at false ones, and the lock needs no price for it.

With several debts, the one that shrank least decides. If any debt grew, is new or stayed as it was, all of the collateral taken out counts. Every rounding counts a little too much, never too little. However an exit is split into steps, no more than the exact part is ever free. Tests check this at random positions and random prices, false ones included.

**We changed this after seeing ten days of real loans** (next section). Before, all collateral that people withdrew while they stayed in debt counted.

### What a ceiling costs honest people

We took ten days of real requests on three mainnet pools, 17 to 27 December 2026, and counted them the way the lock does: [eval/real-loans](../eval/real-loans/README.md). No price we could judge was wrong when these requests came, so every refusal is a cost to an honest user. The ceiling in this count is 5% of what lenders had in each asset on the first day.

- The lock would have refused 45 of 264 requests: 1 on Fixed v2.1, 4 on BLNT Fixed, and 40 on YieldBlent, a pool of $37,577.
- On the two pools above $100,000, 97 of 102 loans pass (95.1%).
- 38 of the 45 were people in debt withdrawing collateral, 19 of them while paying back debt. **Our rule for paying back in step freed none of them.** The 19 came from one account that owed two assets and paid back one, and the debt that shrank least decides.
- A ceiling is a fixed number of tokens, so it ages. One asset had 4 tokens in it on the first day, and 23 withdrawals of it are refused. Raise the ceiling when an asset grows.

Debts taken over from liquidations are not in this count. There were two, both small ([below](#when-a-price-really-crashes)).

### Using it up on purpose

Anybody can borrow up to the ceiling and so block others for one to two hours. **It is cheap, and it takes no money of one's own.** The lock counts what left and never what came back, because money that one person pays back must not make room for another who steals.

- A contract can borrow through the lock, pay back at the pool and take its collateral out, all in one transaction. Then no interest falls due. In our test it costs one unit of rounding (0.0000001 USDC) and the network's fees.
- For a ceiling of 1,000,000 USDC an hour, at the factors of Fixed v2.1, that takes XLM worth about $1.4 million as collateral, for the length of that transaction. The blocker needn't own it: another pool can lend it for exactly that long (a flash loan). Holding the loan for an hour instead costs about $9, at the 7.84% a year we read there on 27 December 2026 (ledger 66218098).
- To keep it up, the blocker has to come back about once in two clock hours, before anybody else borrows. The block is all they get for it.

Meanwhile deposits, repayments, leaving without debt and leaving in step with repaid debt all work. New loans, and other withdrawals of people in debt, don't. **The way out is the owner's:** `set_rule` with a higher ceiling counts at once. Our test shows the block and the way out.

**A higher ceiling also raises what can be lost if both sources are wrong, by the same amount.** In [our test with ten simulated users](TEN-USERS.md#what-went-wrong), honest loans had used up a ceiling of 10,000 sEURC, and the owner raised it to 24,842. Then both sources lied, and an attacker took 12,590. So look at both prices yourself before you raise it, and lower it again afterwards.

## When a price really crashes

That is when liquidations matter most, and liquidators don't need the lock. In our test USTRY falls 20% in one round, for real and on both sources. A borrower owes 600 USDC against 1,000 USTRY, which is now too little by Blend's rules. A stranger starts the liquidation at the pool. Fifteen minutes later a liquidator takes over 360 USDC of the debt, pays it back in the same request and leaves with 468 USTRY worth $374, straight at the pool, while the lock still refuses USTRY's price.

Real liquidators work this way too. In the ten days above, the three pools had 26 such fills ([each with its transaction](../eval/real-loans/liquidations.csv)). In 24 of them the liquidator paid the debt back in the same transaction and owed nothing else in that pool, so the lock would not have been asked. The other two, by one account, kept the debt: 266 XLM and 12 USDC at most. With a lock they would have needed it, and would have counted like loans.

Who can't act in that moment, if they hold or owe the asset that crashed:

- people in debt who want to borrow more, or to take collateral out without paying everything back
- liquidators who want to keep the debt they take over, or who already have a debt in this pool. When the prices pass again, what they keep is still bound by the ceiling

People whose loan is being liquidated can act. More collateral or a smaller debt ends the liquidation at any price, as at every Blend pool, if the pool then finds the loan covered. That request goes through the lock.

For how long depends on the policy. If the second source decides alone (`require_ref` on), until both sources agree, which can be in the same round. If the feed's own history has to be normal as well (off), until the new price has filled half of it: 50 minutes after the first round at that price. A price that keeps moving starts the wait again. If the second source goes silent, it lasts until that one answers or the owner changes the policy.

## Open a pool with the lock

[NEW-POOL.md](NEW-POOL.md) is the page for you: what to decide, one command that opens a pool on the test network, the calls for the main network, what it costs, and when a better price feed is enough.

## For the pool's owner

1. Deploy a policy engine whose DAO is the owner (Shadow mode is enough), and set a policy with a second source for every asset in the pool ([two that we tried](../eval/second-sources/README.md)). The engine holds eight per pool.
2. Deploy the lock with the owner, the pool and the engine. Call `set_rule(asset, cap, max_gap_bps)` for each asset.
3. Let the pool's admin call `propose_admin` with the lock's address, then call `install`. The lock takes the role, remembers the number in force and closes. If the role was offered to anybody else, `install` fails and changes nothing.

While it is installed, the owner uses the lock for Blend's admin functions: `update_pool`, `set_status`, `queue_set_reserve`, `cancel_set_reserve`, `set_emissions_config`. The number given to `update_pool` is kept apart and only counts while a request passes through, so changing a setting can't open the pool by accident.

**The way out is one call.** `give_back(to)` puts the owner's number back and hands the pool to `to`. It asks no price, no feed and no engine. If `to` signs the same call, the role moves at once. If not, the number is back at once and the role waits until `to` accepts it.

There is no upgrade function. This is how to replace a lock without leaving the pool open in between:

1. Set the policies and rules of the new lock.
2. On the old lock, call `update_pool` with `min_collateral` = 170141183460469231731687303715884105726. That is one below the largest number, and no collateral is worth that much either.
3. Call `give_back` on the old lock with the new lock's address, then `install` on the new lock.
4. On the new lock, call `update_pool` with the real number.

From step 2 to step 4 nobody in debt can borrow or withdraw collateral. The pool's status 2 is not enough for this: it stops loans, but not people in debt who withdraw collateral at a wrong price. The test `between_two_doors_the_pool_stays_closed` shows both.

**Before a trial at a pool that is open.** [Check a pool](https://firebreak-stellar.vercel.app/#/check) exports a draft with the pool's assets, sources and gaps. It is incomplete on purpose and can't authorize anything.

1. Match the pool's code, admin rights, price source and assets with a fresh reading. Unknown code: stop.
2. Find out who runs each price source, on which market and in which currency. Two addresses prove no independence. If the pool's own price is a fixed number, give the policy a feed of the same asset that has a real history. Never make up a history.
3. Play the pool's real loan sizes through on a private copy, and one far too large. Look at every honest request that fails. Try `give_back` there too, and check repaying and leaving before and after it.
4. Get an outside review of the contracts and the owners' written yes first.

**Choosing the numbers.**

- The two sources may differ by `ref_max_dev_bps`, and the pool's price by `max_gap_bps` more. An attacker can use that room. Keep the sum well below what the pool's own factors leave: with collateral counted at 75% and debt at 90%, a loan is at most 67.5% of the collateral's value.
- The ceiling should be above the largest honest hour and below what the pool can lose. It is a number of tokens, so change it when the pool grows.

## For an app

Blend has a toolkit for apps, [`@blend-capital/blend-sdk`](https://www.npmjs.com/package/@blend-capital/blend-sdk). We tried version 4.0.0. The loan it builds goes through the lock as it is. **In a small script two lines change, and there is one new case. A whole web app needs [more](#blends-own-web-app), or our library.**

| | Pool without the lock | Pool with the lock |
|---|---|---|
| 1. Where the loan goes | `new PoolContractV2(pool)` | `new PoolContractV2(door)` |
| 2. Who reads the answer | `parseResult(r, PoolContractV2.parsers.submit)` | `parseResult(r, readDoor)`, your own function. Blend's parser expects the new position, so it throws on every answer of the lock, also when the loan was paid |
| 3. New | The loan is paid, or the call fails | It can also answer `Refused`: nothing was lent, and the user should learn why |

[`examples/borrow-through-the-door.ts`](../examples/borrow-through-the-door.ts) has all three. It sends the same loans to a pool without the lock and to one with it, on testnet, with a new wallet and no key of ours. It takes about 100 seconds, and 40 more for the install:

```sh
cd examples && npm ci && node borrow-through-the-door.ts
```

In our run both pools paid 10 sUSDC at the normal price ([without](https://stellar.expert/explorer/testnet/tx/8734e9614b804a46c4803481a0ead851bf06648745eeed10dcfee952b382b2cc), [with](https://stellar.expert/explorer/testnet/tx/a3010f695738ae1f49aaab96218daeb0e1d21b0303d59118e132fb1852a852dd)). At the false price the pool without the lock [paid 1,000 sUSDC](https://stellar.expert/explorer/testnet/tx/efe1f45acd023e96341130d64fa8536c52751c550f216bf5a8b0d1aa266229de), and the lock [refused](https://stellar.expert/explorer/testnet/tx/331c17b9d6203e0e9f62c8afc443aa624f2060b6a5f04f8c80eb8f18ba23b6e8). In the script `flashLoan` changes in the same two lines ([paid](https://stellar.expert/explorer/testnet/tx/31f77c499111fea78ba3bd0a299445cb505ce238c81433be07d570367abd945e), [refused](https://stellar.expert/explorer/testnet/tx/642fa088dea864e44777df6fd71b8e316df26bfea522cfb53996349f590a358c)).

What a real app has to get right:

- **A successful transaction may have lent nothing.** `Refused` succeeds, in the simulation (the trial run before the user signs) and on the ledger. Read the answer both times, because the price can turn bad in between: [here](https://stellar.expert/explorer/testnet/tx/1302a47755228a1dc4c6c93a5fe135032a7f1a85b068b63765b019cae43a9445) the simulation said `Done` and the ledger said `Refused`.
- **`prepareTransaction` hides the refusal.** This function of Stellar's own toolkit simulates and drops the answer. Use `simulateTransaction`, read the answer, then `assembleTransaction`.
- **Tell the user the reason.** The example has a sentence for each of the six.
- **The lock's own errors get wrong names.** They are numbered 1 to 7, and Blend's `parseError` has other names for these numbers. A loan above the ceiling (2, `OverCeiling`) comes out as `OperationNotSupportedError`. Errors of the pool, from 1200 on, come out right. The build with [the worst-price rule](WORST-PRICE.md) has one more, 8 (`NotCovered`), which comes out as `NegativeAmountError`.
- **The new position is not in the answer.** Read it at the pool afterwards, with `pool.loadUser(user)`. To show it before the user signs, take it from the simulation's `stateChanges`, with `Positions.fromLedgerEntryData`.
- **The pool's `min_collateral` is out of reach on purpose.** The owner's own number is `normal()` at the lock.

Everything an app reads still comes from the pool. Deposits and repayments may go to either address.

An app can find the lock by itself: it is the pool's admin, `pool.metadata.admin` in Blend's toolkit. Any contract can be an admin, though. So check first that its code is the lock's, sha256 `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. GitHub's Windows machine [builds the same bytes](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52166438101) from the source. A Linux build has the same size and another hash. With [the worst-price rule](WORST-PRICE.md) it is `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`.

A test compares the arguments in both contract files, so we notice if they drift apart: [`door-interface.test.ts`](../packages/sdk/test/door-interface.test.ts).

### Blend's own web app

**With [our library](../packages/adapter/README.md) it takes 8 added lines, and 4 go.** It reads from the chain whether a pool has our lock, sends the loan there, and turns a refusal into an error with the reason. It doesn't find a lock behind [the switch](SWITCH.md), and it doesn't help contracts that borrow or wallets that build loans. [Without the library](../examples/blend-ui/README.md) it took 120 added lines in 5 files.

Both ran on the test network with a program as the user and a stand-in for the wallet. We have not tried real wallets, phones or the auction form. Nobody at Blend asked for either change or has reviewed it.

## A pool whose admin can only set the status

At the two pools that lent on 27 December 2026, Fixed v2.1 and BLNT Fixed, the admin is a small contract that can only set the pool's status. Nobody there can change `min_collateral`, so the lock can't be installed by itself. A second small contract of ours, **the switch**, goes in between: it keeps the pool in a status in which Blend refuses every new loan, and opens it only for a request that the lock allows, in the same transaction.

It is the same lock, to the byte. It has not been audited, it runs on the test network only, and nobody at either pool has agreed to it or asked for it. **[SWITCH.md](SWITCH.md)** has the rest: how owners put it in and take it out, which of the 15 opened pools can take what, costs, tests and transactions.

### What the switch leaves open

**Collateral can still leave at a false price.** The lock then checks every new loan, but no status stops people in debt from taking their collateral out. The lenders can lose everything those people owe by then, and the hourly ceiling only slows down how that grows. On the test network somebody who owed 100 test dollars took enough out that 96.83 of them had no cover. The lock alone, at a pool whose admin has every right, stops this. [The full list](SWITCH.md#what-the-switch-leaves-open).

## Limits

- **By itself it needs the full admin role.** We found no large open mainnet pool that could install it that way today. At Fixed v2.1 the admin is a contract that may only set the status. There it takes [the switch](SWITCH.md), and stops less.
- **It excludes the emergency stop.** Both need to be the pool's admin.
- **Liquidations at a bad price stay open.** Anybody can start one straight at the pool, and Blend has no setting that stops it. The borrower can end it as at every Blend pool, with more collateral or a smaller debt, but has to send that through the lock. It works at any price, if the pool then finds the loan covered. In an earlier version one wrong source was enough to keep them from it, until the liquidation gave their collateral away for nothing. Our test [`a_liquidation_ends_at_any_price_as_without_the_door`](../contracts/firebreak-door/src/test/attacks.rs) has every case, next to the same pool without the lock.
- **At a false high price a borrower can end a liquidation that was right,** as at every Blend pool. That price buys no loan, and anybody can start the liquidation again. The test is [`a_false_high_price_ends_a_right_liquidation`](../contracts/firebreak-door/src/test/attacks.rs).
- **The lock does not see liquidations.** They run straight at the pool on Blend's own terms: the longer nobody bids, the less the bidder pays, down to nothing after [400 ledgers](https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/auctions/auction.rs#L212-L221), about 33 minutes. So a pool with the lock still needs somebody who bids, as every Blend pool does. Debt that is left over goes to the backstop.
- **The pool's insurance fund (the backstop) sells bad debts and interest at the pool's own price, straight at the pool.** A false price can make it sell at a loss. The lock doesn't stop that, and Blend has no setting that does.
- **If the lock breaks, borrowers must repay in full to leave or to end a liquidation,** until the owner calls `give_back`. When a price source goes silent, that holds for leaving.
- **If the owner's key is lost, nobody can take the pool back.** Use an account with several signers.
- **It is only as good as the two sources.** Two feeds that are wrong together pass. Then only the ceiling is left. In [our test with the real price contracts](../eval/second-sources/README.md#a-feed-that-climbs-and-two-that-climb-together) both climb by 10% a round, and the lock pays from the fourth round on for XLM, up to the ceiling, and two hours later the same again.
- **Whoever controls the first source can fake its history.** Then, if the second source agrees, the lock pays at once.
- **With two or more of the 19 earlier prices missing it lends nothing,** at the setting we recommend. [What such a gap means](WORST-PRICE.md#rounds-that-are-missing).
- **Whoever moves only one of the two sources stops loans.** People in debt who touch that asset can't borrow or take collateral out for as long as the two disagree. Deposits, repayments, ending one's own liquidation and leaving without a debt go on.
- **Eight assets at most.** The policy engine holds eight policies per pool, and the lock refuses an asset without one. Eight in one request fit into a transaction with our light test feeds. We haven't measured that with real price contracts, which need more memory. People in debt can't use a ninth asset. If they hold it as collateral, their only way out is to pay everything back.
- **Whoever sets the pool up can choose badly, and the contracts don't stop it.** Two settings matter most, and neither the lock nor the policy engine enforces them:
  - **`min_history` should be 18.** It says how many of the 19 earlier prices have to be there before the lock judges. The engine takes any number from 1 to 19. With 9, ten false prices in a row were enough in our test when ten or more earlier ones were missing, with 18 it took 19 ([the table](WORST-PRICE.md#rounds-that-are-missing)).
  - **The collateral factor has to be below 100%.** The next point says why.

  Only our tools look at them. `new-pool.ts --plan` refuses both, the first unless you add `--accept-short-history`. `pool-test.ts` refuses the second and warns about the first. Whoever calls the contracts without these tools gets no warning, so a pool team has to check both numbers itself. Anybody can read both numbers on the network: `policy` on the engine, and `get_reserve` on the pool.
- **Never set a collateral factor of 100% with the lock.** Then a high enough false price of the pool's own source lets anybody borrow, straight at the pool and through the lock. The second source, the ceiling and [the worst-price rule](WORST-PRICE.md) don't stop it. The more tokens somebody brings, the lower that price can be: with 100,000 of them it was about 17 quintillion dollars each. At 75% and 99% the same prices got nothing. The lock doesn't look at this number, neither at `install` nor at `set_rule`. **So before you install it on a pool that is already open, check the factor of every asset.** The highest we found on mainnet was 95%, on [27 December 2026](../packages/census/snapshots/census-2026-12-27.json). `new-pool.ts` refuses 100%. The test is [`collateral_that_counts_in_full_opens_the_pool`](../contracts/firebreak-door/src/test/attacks.rs).
- **Very large amounts of a token with 18 decimals don't fit.** With more than 170 million such tokens in one position the lock's arithmetic fails, and that person can only repay everything and leave. Stellar's own assets have 7 decimals and don't get there.
- **Anybody can use up the ceiling** and block others for one to two hours, for little more than fees ([above](#using-it-up-on-purpose)).
- **Blend's own page and other apps can't borrow from such a pool** until they call the lock ([what changes in an app](#for-an-app)). It takes 8 added lines in Blend's own web app, with [our library](../packages/adapter/README.md). Blend hasn't reviewed that library, and it doesn't help at the two pools that lend today. A contract that calls it has to read the answer: `Refused` is not an error.
- **A refusal is only recorded if somebody sends the transaction.** A wallet that simulates first sees the refusal and usually won't send it.
- **Loans run one after another.** Each one writes the pool's settings, so other calls to the pool in the same ledger wait their turn.
- **On a network it has only run on testnet,** in our own pools and with prices we made up: [the recorded story](../deployments/testnet-door.json) and the [attack log](ATTACK-LOG.md).
- **Blend's `submit_with_allowance` has no counterpart in the lock.** Straight at the pool it is refused like the others.

## What it costs

One request that deposits, borrows two assets and takes collateral out, in a pool with three assets, each judged on its feed and a second source. Measured on the built contract files with light price feeds of ours, not on a network. We read the limits from mainnet on 27 December 2026. Real price contracts need more: [measured with the switch](SWITCH.md#costs-and-checks), one loan took up to 26.7 MB.

| Per transaction | Paid | Refused | Mainnet allows |
|---|---|---|---|
| Instructions | 27.2 million | 16.0 million | 400 million |
| Memory | 8.2 MB | 6.7 MB | 41.9 MB |
| Ledger entries, read and written | 61 | 32 | 400 |
| Written among them | 15 | 1 | 200 |
| Bytes written | 3,684 | 76 | 132,096 |
| Bytes of events | 2,120 | 184 | 16,384 |

The test `the_whole_transaction_fits_with_room_to_spare` fails if one of these goes above three quarters of its limit.

## Check it yourself

```sh
cargo test -p firebreak-door
```

This runs Blend's deployed pool code, our policy engine and the lock together. The calls of borrowers and liquidators carry real signatures. One test makes random calls in random order and checks after each that the number reads closed, that nobody in debt borrowed or withdrew collateral at an abnormal price, and that no hour went above the ceiling.

We also put 61 mistakes into the lock, one at a time, and a test catches each one. They go into the earlier lock, the build without `worst-price`; [worst-price.ts](../scripts/mutants/worst-price.ts) puts them and the new rule's own into the current lock. Some got past our first tests, so we added tests. [Every mistake](../scripts/mutants/README.md#the-lock).

The same tests on the built contract files:

```sh
stellar contract build --locked --package firebreak-door --out-dir <folder>
cp deployments/wasm/firebreak_policy.wasm deployments/wasm/thin_market_oracle.wasm <folder>
FIREBREAK_WASM_DIR=<absolute folder> cargo test -p firebreak-door
```

On Stellar's test network, with new wallets and without a key of ours:

```sh
bash scripts/try-door.sh           # February's attack in five ways on two equal pools, one with the door. 1 to 2 minutes
node scripts/new-pool.ts           # opens a new pool with the door and tries it. About 5 minutes
node scripts/attack-log.ts count   # recounts the attack log
```
