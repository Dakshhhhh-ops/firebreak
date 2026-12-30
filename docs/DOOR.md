# The lock (called `door` in the code)

One source, two builds on the test network:

| Lock | Build | sha256 of the file | Address |
|---|---|---|---|
| **The current lock, v3**, with the [worst-price rule](WORST-PRICE.md) and the fix for liquidators who keep the debt | the default, [built again on Linux](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52482353253) | `5b65c0b38cb6a8053bf00974edab5f1e328bf99f46bbb6b398cb31006fa39142` | `CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z`, [its record](../deployments/testnet-lock-v3.json) |
| The lock of 28 December 2026: earlier lock, still running, in the pools of the [public log](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log) | the default of its own source | `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926` | `CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B` |
| The earlier lock, without that rule. When both price sources tell the same lie, it pays | `--no-default-features` | `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1` | `CDWJGBDW2GOEYVARZ7Z2MPBU2KE52XAESBU7NRQXU5T4EEB6TV3A6QT6` |

Every pool has a lock of its own. `new-pool.ts`, `install-lock.ts` and the site put in the second row's code by default, which has the same rule for loans. `node scripts/install-lock.ts ... --wasm deployments/wasm/firebreak_door_v3.wasm` puts in v3.

**A separate, optional product,** not part of the emergency stop. It has not been audited, and no mainnet pool uses it. [The long version of this page](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/DOOR.md) has every example and transaction, as of 28 December 2026.

**In one sentence:** in a pool with the lock, nobody can borrow, or withdraw collateral while in debt, unless the prices are checked in the same transaction, and no bot has to run for that check. Liquidators who fill and repay in one request go through at any price. A liquidator who keeps the debt goes through in a real crash, when every second source is fresh and agrees with the new price, and only if the debt taken over is still covered at the worst of the last 20 prices ([when a price really crashes](#when-a-price-really-crashes)).

**For a pool whose owners can only set its status,** like Fixed v2.1, there is [a second small contract](SWITCH.md) that goes in between. New loans then need the lock as well, but collateral can still leave at a false price.

Code: [`contracts/firebreak-door`](../contracts/firebreak-door/src/lib.rs). It works on Blend v2's own pool code, unchanged. What we tried against it: [DOOR-ATTACKS.md](DOOR-ATTACKS.md).

## How it works

Blend has a setting called `min_collateral`: the least collateral that somebody with a debt may have. Blend checks it after a loan, a withdrawal of collateral, a debt taken over from an auction and the end of a liquidation, and skips it for anybody who ends without debt.

1. The lock is the pool's admin. It keeps `min_collateral` at the largest possible number, so Blend refuses every request that would need the check.
2. A borrower calls the lock's `submit` or `flash_loan` with the same arguments as Blend's own.
3. The lock checks the price of everything the borrower holds as collateral or debt, and of everything the request asks for. If nothing can leave the pool with the request, no price has to pass.
4. If the prices pass, and there is room under the ceiling, it lowers the number, passes the request on, and raises it again.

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

Nobody can slip in between: Soroban refuses any call back into a contract that is still running, and Blend makes its own check before the receiver of a flash loan gets control. The borrower's signature is worth nothing for another amount, another receiver, a second time, or straight at the pool.

| Request | Straight to the pool | Through the lock |
|---|---|---|
| Deposit, repay, withdraw a deposit that isn't collateral | Works | Works |
| Withdraw collateral without a debt, or repay everything and withdraw | Works | Works, at any price |
| Flash loan that is repaid in the same transaction | Works | Works, at any price |
| Borrow, withdraw collateral while in debt, or a flash loan that leaves a debt | Refused | Only if the prices pass |
| Take over a debt from a liquidation and keep it | Refused | Only if the prices pass, or in v3 in a real crash when every second source agrees. Covered at the worst recent prices, and it counts like a loan |
| Take it over and repay it at once, owing nothing else | Works | Works, at any price |
| Cancel a liquidation of your own loan while in debt, also with more collateral or a repayment | Refused | Works, at any price, if the pool then finds the loan covered |
| Cancel it and pay back everything in the same request | Works | Works, at any price |
| **Start a liquidation** | **Works, also at a bad price** | Not needed |

## What has to be true of a price

For each asset, in this order:

1. The owner has set a rule and a policy for it. If not: `NoRule`.
2. The policy engine calls the price normal, with the same code and rule as the emergency stop ([SPEC.md](SPEC.md)). A bad price: `Abnormal`. Missing, old, or too little history: `CannotJudge`. If the engine fails: `EngineFailed`.
3. A second, independent source answered in time and agrees. If not: `NoSecondSource`.
4. The price the pool is about to use is the one that was judged, within a gap the owner sets. If not: `PoolPriceDiffers`. A pool can read its price through an adapter that lags a round behind the feed.

**Why a second source.** The rule compares the newest price with the median of the rounds before it. Somebody who holds a bad price for 50 minutes owns that median, and the feed's own history then calls the bad price normal. Searching the stored rounds for a jump only makes the attacker wait longer, 100 minutes. With a second source they have to hold a false price on two feeds at once.

The engine refuses a second source that is the same contract as the feed. **It can't tell whether two contracts read the same thin market.** That is for the owner to find out. An asset can have up to four second sources, and one that agrees is enough: this keeps loans going when one is silent, and it gives an attacker one more to choose from.

`require_ref` decides what happens after an attack or a real jump. On: the lock passes as soon as both sources agree. Off: the feed's own history has to be normal too, 50 minutes more, which also stops honest borrowers. In [our test with ten simulated users](TEN-USERS.md#the-four-long-runs), off refused 454 of 3,394 honest loans while both prices were right, and lent $16,771 that nothing covered while both sources lied. On refused 0 of 2,929 and lent $23,175.

## The ceiling

Somebody may move both sources, or climb slowly enough that no rule notices. So the lock also has a limit that looks at no price: for each asset, how many tokens may leave in any 60 minutes, as new debt or as collateral of people who stay in debt.

- It counts for the whole pool, so more accounts don't help, and each asset apart, so a pool with three assets can lose three limits in an hour.
- It counts the balance of a request. A loan or a taken-over debt repaid in the same request uses up nothing, and neither does a request that ends without debt.
- A debt taken over from a liquidation and kept counts like a loan. **At first it didn't,** and we found that by attacking our own contract (test `a_debt_taken_over_counts_like_a_loan`).
- The hour before counts in full, so no 60 minutes see more than the limit. What was used is free again after one to two hours.
- A request above it fails with `OverCeiling`, which is not recorded on the ledger. A limit of 0 closes an asset to all that counts.

**It is a limit per hour, not "no loss".** Over many hours it adds up. It buys time for people. On testnet we made both sources lie on purpose, and the lock [paid out 61,249.28 sXLM](https://stellar.expert/explorer/testnet/tx/55112faef1d4f6d0ba111ab5fe905a880d3ea5e3c44a87d7572d05d437efd873) in test tokens. It [refused the same loan a second time](https://stellar.expert/explorer/testnet/tx/7a451ef813124b10905cc7a6e34a42b1a5f76a83feb09736d3250bc3d8e7440e), because the ceiling there was 100,000 an hour.

**Paying back in step.** Somebody who pays back 30% of a loan may take 30% of the collateral out, and nothing counts; taking 40% counts as 10%. The prices still have to pass. Both sides shrink by the same factor, so the position stays covered as well as before at any price, true or false. With several debts, the one that shrank least decides. If any debt grew, is new or stayed as it was, all collateral taken out counts. Rounding counts a little too much, never too little.

### What a ceiling costs honest people

In ten days of real requests on three mainnet pools, 17 to 27 December 2026, with a ceiling of 5% of what lenders had ([eval/real-loans](../eval/real-loans/README.md)):

- The lock would have refused 45 of 264 requests: 1 on Fixed v2.1, 4 on BLNT Fixed, and 40 on YieldBlent, a pool of $37,577. No price we could judge was wrong then, so every refusal is a cost to an honest user. On the two pools above $100,000, 97 of 102 loans pass.
- 38 of the 45 were people in debt withdrawing collateral, 19 of them while paying back debt. **Our rule for paying back in step freed none of them:** one account owed two assets and paid back one.
- A ceiling is a fixed number of tokens, so it ages. One asset had 4 tokens in it on the first day, and 23 withdrawals of it are refused. Raise it when an asset grows.

Two small debts taken over from liquidations are not in this count.

### Using it up on purpose

Anybody can borrow up to the ceiling and so block others for one to two hours. **It is cheap, and it takes no money of one's own.** The lock counts what left and never what came back, because money that one person repays must not make room for another who steals.

- A contract can borrow, pay back and take its collateral out in one transaction. In our test that costs 0.0000001 USDC and the network's fees. For a ceiling of 1,000,000 USDC an hour, at Fixed v2.1's factors, it takes XLM worth about $1.4 million for the length of that transaction, and another pool can lend it. Holding the loan for an hour instead costs about $9.
- The blocker has to come back about once in two clock hours, before anybody else borrows, and gets nothing else for it.

Meanwhile deposits, repayments, leaving without debt and leaving in step all work. New loans, and other withdrawals of people in debt, don't. **The way out is the owner's:** `set_rule` with a higher ceiling counts at once.

**A higher ceiling also raises what can be lost if both sources are wrong, by the same amount.** In [our test with ten simulated users](TEN-USERS.md#what-went-wrong), the owner raised a used-up ceiling of 10,000 sEURC to 24,842. Then both sources lied, and an attacker took 12,590. So look at both prices yourself before you raise it, and lower it again afterwards.

## When a price really crashes

Then liquidations matter most. Liquidators who fill and repay in one request go through, at any price. A liquidator who keeps the debt goes through the lock: the fill is not in `BRINGS`, so the lock judges its prices and counts the debt against the hourly ceiling like a loan (`a_liquidator_who_keeps_the_debt_needs_the_door`). In v3 a fill alone gets past a price that the check calls abnormal only when every second source is fresh and agrees with it, as in a real crash, and the debt taken over must still be covered at the worst of the last 20 prices (`in_a_crash_a_liquidator_who_keeps_the_debt_gets_through`). A pushed price that a second source contradicts is still refused (`a_fill_is_judged_by_what_it_brings`). If every source lies together, the lock can't tell that from a crash: then only the worst-price rule and the ceiling stand. The earlier locks refuse that liquidator until the price settles (`in_a_crash_liquidators_work_while_the_door_refuses`). In our test USTRY falls 20% in one round, for real. A stranger starts the liquidation of a loan of 600 USDC at the pool. Fifteen minutes later a liquidator takes over 360 USDC, pays it back in the same request and leaves with 468 USTRY worth $374, while the lock still refuses USTRY's price. Of the 26 [real fills](../eval/real-loans/liquidations.csv) in the ten days above, 24 worked this way. The other two kept the debt, 266 XLM and 12 USDC at most, and would have needed the lock.

Who can't act in that moment, if they hold or owe the asset that crashed:

- people in debt who want to borrow more, or to take collateral out without paying everything back
- liquidators who keep the debt and borrow or take collateral out in the same request
- at the earlier locks, every liquidator who wants to keep the debt

People whose loan is being liquidated can act: more collateral or a smaller debt ends the liquidation at any price, through the lock, if the pool then finds the loan covered.

How long it lasts: with `require_ref` on, until both sources agree, which can be in the same round. With it off, 50 minutes after the first round at the new price, and a price that keeps moving starts the wait again. If the second source goes silent, until it answers or the owner changes the policy.

## Open a pool with the lock

[NEW-POOL.md](NEW-POOL.md) is the page for you: what to decide, one command that opens a pool on the test network, the calls for the main network, what it costs, and when a better price feed is enough.

## For the pool's owner

1. Deploy a policy engine whose DAO is the owner (Shadow mode is enough), and set a policy with a second source for every asset ([two that we tried](../eval/second-sources/README.md)). The engine holds eight per pool.
2. Deploy the lock with the owner, the pool and the engine. Call `set_rule(asset, cap, max_gap_bps)` for each asset.
3. Let the pool's admin call `propose_admin` with the lock's address, then call `install`. The lock takes the role, remembers the number in force and closes. If the role was offered to anybody else, `install` fails and changes nothing.

From then on the owner uses the lock for `update_pool`, `set_status`, `queue_set_reserve`, `cancel_set_reserve` and `set_emissions_config`. A new `min_collateral` is kept apart and only counts while a request passes through, so it can't open the pool by accident.

**The way out is one call.** `give_back(to)` puts the owner's number back and hands the pool to `to`. It asks no price, no feed and no engine. If `to` signs the same call, the role moves at once, otherwise when `to` accepts it.

There is no upgrade function. To replace a lock without leaving the pool open in between:

1. Set the policies and rules of the new lock.
2. On the old lock, call `update_pool` with `min_collateral` = 170141183460469231731687303715884105726, one below the largest number.
3. Call `give_back` on the old lock with the new lock's address, then `install` on the new lock.
4. On the new lock, call `update_pool` with the real number. Until then nobody in debt can borrow or withdraw collateral.

The pool's status 2 is not enough for this: it doesn't stop people in debt from withdrawing collateral at a wrong price (test `between_two_doors_the_pool_stays_closed`).

**Choosing the numbers.** The two sources may differ by `ref_max_dev_bps`, and the pool's price by `max_gap_bps` more. An attacker can use that room, so keep the sum well below what the pool's own factors leave: with collateral counted at 75% and debt at 90%, a loan is at most 67.5% of the collateral's value. The ceiling should be above the largest honest hour and below what the pool can lose.

### Handing it the admin role

What the lock does with the role is all in [`lib.rs`](../contracts/firebreak-door/src/lib.rs):

- **It moves no money of its own accord.** It has no token client. At the pool it calls `submit` and `flash_loan` only for a borrower who signs that same request, and `update_pool` to open and close around it. Price feeds and the policy engine it only reads.
- **The owner keeps Blend's admin functions through it:** `update_pool`, `set_status`, `queue_set_reserve`, `cancel_set_reserve` and `set_emissions_config`, each with the owner's signature.
- **The owner takes the role back with one call,** `give_back`, which asks no price, no feed and no engine.
- **What it can't do:** nobody can change its code or its owner. It has no upgrade function and no call that sets a new owner, so a new owner means a new lock. If the owner's key is lost, nobody can take the pool back. It has not been audited.

## For an app

The loan that [`@blend-capital/blend-sdk`](https://www.npmjs.com/package/@blend-capital/blend-sdk) 4.0.0 builds goes through the lock as it is. In a small script two lines change, and there is one new case:

| | Pool without the lock | Pool with the lock |
|---|---|---|
| 1. Where the loan goes | `new PoolContractV2(pool)` | `new PoolContractV2(door)` |
| 2. Who reads the answer | `parseResult(r, PoolContractV2.parsers.submit)` | `parseResult(r, readDoor)`, your own function. Blend's parser throws on every answer of the lock, also when the loan was paid |
| 3. New | The loan is paid, or the call fails | It can also answer `Refused`: nothing was lent, and the user should learn why |

[`examples/borrow-through-the-door.ts`](../examples/borrow-through-the-door.ts) has all three, also for flash loans, and sends the same loans to a pool with and one without the lock on testnet, in about 100 seconds: `cd examples && npm ci && node borrow-through-the-door.ts`.

What a real app has to get right:

- **A successful transaction may have lent nothing.** `Refused` succeeds, in the simulation and on the ledger. Read the answer both times: [here](https://stellar.expert/explorer/testnet/tx/1302a47755228a1dc4c6c93a5fe135032a7f1a85b068b63765b019cae43a9445) the simulation said `Done` and the ledger said `Refused`.
- **`prepareTransaction` hides the refusal.** Use `simulateTransaction`, read the answer, then `assembleTransaction`. Tell the user the reason; the example has a sentence for each of the six.
- **The lock's own errors get wrong names** in Blend's `parseError`. They are numbered 1 to 7, and 8 (`NotCovered`) with [the worst-price rule](WORST-PRICE.md). `OverCeiling` (2) comes out as `OperationNotSupportedError`, 8 as `NegativeAmountError`. Errors of the pool, from 1200 on, come out right.
- **The new position is not in the answer.** Read it at the pool afterwards, or from the simulation's `stateChanges`.
- **The pool's `min_collateral` is out of reach on purpose.** The owner's own number is `normal()` at the lock.

Everything an app reads still comes from the pool. The lock is the pool's admin, `pool.metadata.admin`. Any contract can be an admin, so check that its code is the lock's: sha256 `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`, or with the worst-price rule `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`. GitHub's Windows machine [builds the same bytes](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52166438101) from the source. A Linux build has the same size and another hash.

### Blend's own web app

**With [our library](../packages/adapter/README.md) it takes 8 added lines, and 4 go.** The library has 201 lines. It reads from the chain whether a pool has our lock, sends the loan there, and turns a refusal into an error with the reason. On the test network [all 19 steps passed](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52263800144).

- It doesn't find a lock behind [the switch](SWITCH.md), so it doesn't help at Fixed v2.1 or BLNT Fixed.
- It doesn't help contracts that borrow, or wallets that build loans.
- We tried false locks against it only in unit tests, not on a network.
- It isn't on npm. Nobody at Blend asked for it or has reviewed it.

**Without the library it took 120 added lines in 5 files,** on a copy of Blend's app of 10 December 2026, and [all 20 steps passed](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52173912711) with a program as the user and a stand-in for the wallet. With only the address changed, the loan form was still loading after 45 seconds. [The change and the run](../examples/blend-ui/README.md). We have not tried real wallets, phones or the auction form.

## A pool whose admin can only set the status

At the two pools that lent on 27 December 2026, Fixed v2.1 and BLNT Fixed, the admin is a small contract that can only set the pool's status. Nobody there can change `min_collateral`, so the lock can't be installed by itself. A second small contract of ours, **the switch**, goes in between: it keeps the pool in a status in which Blend refuses every new loan, and opens it only for a request that the lock allows, in the same transaction.

It is the same lock, to the byte. It has not been audited, it runs on the test network only, and nobody at either pool has agreed to it or asked for it. **[SWITCH.md](SWITCH.md)** has the rest: how owners put it in and take it out, which of the 15 opened pools can take what, costs, tests and transactions.

### What the switch leaves open

**Collateral can still leave at a false price.** The lock then checks every new loan, but no status stops people in debt from taking their collateral out. The lenders can lose everything those people owe by then, and the hourly ceiling only slows down how that grows. On the test network somebody who owed 100 test dollars took enough out that 96.83 of them had no cover. The lock alone, at a pool whose admin has every right, stops this. [The full list](SWITCH.md#what-the-switch-leaves-open).

## Limits

- **By itself it needs the full admin role.** We found no large open mainnet pool that could install it that way today. At Fixed v2.1 the admin is a contract that may only set the status. There it takes [the switch](SWITCH.md), and stops less.
- **It excludes the emergency stop.** Both need to be the pool's admin.
- **Liquidations at a bad price stay open.** Anybody can start one straight at the pool, and Blend has no setting that stops it. The borrower can end it at any price with more collateral or a smaller debt, but has to send that through the lock. In an earlier version one wrong source was enough to keep them from it, until the liquidation gave their collateral away for nothing ([test](../contracts/firebreak-door/src/test/attacks.rs) `a_liquidation_ends_at_any_price_as_without_the_door`).
- **At a false high price a borrower can end a liquidation that was right,** as at every Blend pool. That price buys no loan, and anybody can start it again (test `a_false_high_price_ends_a_right_liquidation`).
- **The lock doesn't see a liquidation start, nor a fill that repays at once.** Starting one is the pool's own call, at the pool's price, also a false one. A fill that keeps the debt goes through the lock, and in v3 it passes in a real crash when every second source agrees ([above](#when-a-price-really-crashes)). The longer nobody bids, the less the bidder pays, down to nothing after 400 ledgers, about 33 minutes. So the pool still needs somebody who bids, as every Blend pool does. Debt that is left over goes to the backstop.
- **The pool's insurance fund (the backstop) sells bad debts and interest at the pool's own price, straight at the pool.** A false price can make it sell at a loss. The lock doesn't stop that, and Blend has no setting that does.
- **If the lock breaks, borrowers must repay in full to leave or to end a liquidation,** until the owner calls `give_back`. When a price source goes silent, that holds for leaving.
- **If the owner's key is lost, nobody can take the pool back.** Use an account with several signers.
- **It is only as good as the two sources.** Two feeds that are wrong together pass. Then only the ceiling is left. In [our test with the real price contracts](../eval/second-sources/README.md#a-feed-that-climbs-and-two-that-climb-together) both climb by 10% a round, and the lock pays from the fourth round on for XLM, up to the ceiling, and two hours later the same again.
- **Whoever controls the first source can fake its history.** Then, if the second source agrees, the lock pays at once.
- **With two or more of the 19 earlier prices missing it lends nothing,** at the setting we recommend. [What such a gap means](WORST-PRICE.md#rounds-that-are-missing).
- **Whoever moves only one of the two sources stops loans.** People in debt who touch that asset can't borrow or take collateral out for as long as the two disagree. Deposits, repayments, ending one's own liquidation and leaving without a debt go on.
- **Eight assets at most.** The engine holds eight policies per pool, and the lock refuses an asset without one. Eight in one request fit into a transaction with our light test feeds. We haven't measured that with real price contracts. People in debt who hold a ninth asset as collateral can only leave by paying everything back.
- **Whoever sets the pool up can choose badly, and the contracts don't stop it.** Only our tools look: `new-pool.ts --plan` refuses both settings below, the first unless you add `--accept-short-history`. `pool-test.ts` refuses the second and warns about the first. Whoever calls the contracts without these tools gets no warning, so a pool team has to check both numbers itself. Anybody can read both on the network: `policy` on the engine, and `get_reserve` on the pool.
  - **`min_history` should be 18:** how many of the 19 earlier prices have to be there. The engine takes any number from 1 to 19. With 9, ten false prices in a row were enough in our test when ten or more earlier ones were missing, with 18 it took 19 ([the table](WORST-PRICE.md#rounds-that-are-missing)).
  - **The collateral factor has to be below 100%.** At 100% a high enough false price of the pool's own source lets anybody borrow, straight at the pool and through the lock. The second source, the ceiling and [the worst-price rule](WORST-PRICE.md) don't stop it. With 100,000 tokens that price was about 17 quintillion dollars each, and more tokens need less. At 75% and 99% the same prices got nothing. **So before you install the lock on a pool that is already open, check the factor of every asset.** The highest we found on mainnet was 95%, on [27 December 2026](../packages/census/snapshots/census-2026-12-27.json). The test is [`collateral_that_counts_in_full_opens_the_pool`](../contracts/firebreak-door/src/test/attacks.rs).
- **Very large amounts of a token with 18 decimals don't fit.** With more than 170 million such tokens in one position the lock's arithmetic fails, and that person can only repay everything and leave. Stellar's own assets have 7 decimals.
- **Anybody can use up the ceiling** and block others for one to two hours, for little more than fees ([above](#using-it-up-on-purpose)).
- **Blend's own page and other apps can't borrow from such a pool** until they call the lock ([what changes in an app](#for-an-app)). A contract that calls it has to read the answer: `Refused` is not an error.
- **A refusal is only recorded if somebody sends the transaction.** A wallet that simulates first usually won't.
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
cargo test -p firebreak-door       # Blend's deployed pool code, our engine and the lock together, with real signatures
bash scripts/try-door.sh           # testnet: February's attack in five ways on two equal pools. 1 to 2 minutes
node scripts/attack-log.ts count   # recounts the attack log
```

One test makes random calls and checks after each that the number reads closed, that nobody in debt borrowed or withdrew collateral at an abnormal price, and that no hour went above the ceiling. We also put 61 mistakes into the lock, one at a time, and a test caught each one, in [the run of 27 December](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52168311204) and again in [the run of 28 December](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52395946780), on the code as it is now. They go into the earlier lock, the build without `worst-price`; [worst-price.ts](../scripts/mutants/worst-price.ts) puts them and the new rule's own into the current lock. Some got past our first tests, so we added tests ([how each was noticed](../scripts/mutants/README.md)).

The same tests on the built contract files:

```sh
stellar contract build --locked --package firebreak-door --out-dir <folder>
cp deployments/wasm/firebreak_policy.wasm deployments/wasm/thin_market_oracle.wasm <folder>
FIREBREAK_WASM_DIR=<absolute folder> cargo test -p firebreak-door
```

## How it works, line by line

The lock (`door` in the code) is the admin of one Blend v2 pool. It keeps the pool's `min_collateral` at the largest number there is, so Blend's own, unchanged pool refuses every request that would leave somebody in debt after a loan or a withdrawal of collateral. The only way past is one Soroban call to the lock, which judges the prices, opens, passes the request on and closes again, all in the borrower's own transaction. Code: [`contracts/firebreak-door/src/lib.rs`](../contracts/firebreak-door/src/lib.rs).

### One transaction

Line numbers are in `contracts/firebreak-door/src/lib.rs` [as it stood before v3](https://github.com/Dakshhhhh-ops/firebreak/blob/42a3ab28365aa83ca49fded6e15bfabc98fdf27c/contracts/firebreak-door/src/lib.rs), the source of the 28 December lock, unless the note names another file. v3 adds the strict mode and the check of a fill in a crash, which moves the lines below it. `flash_loan` (lines 233-243) runs the same `forward` with the loan's asset added.

```mermaid
sequenceDiagram
    autonumber
    participant B as Borrower (from)
    participant D as The lock
    participant E as Policy engine
    participant F as Feed and second sources
    participant P as Blend pool, unchanged
    Note over P: min_collateral = i128 MAX (CLOSED, line 45)
    B->>D: submit(from, spender, to, requests) lines 215-221
    Note over B,D: AUTH 1: from.require_auth(), and spender's if different, lines 222-225
    D->>P: get_config, get_reserve_list, get_positions(from) lines 558-560
    Note over D: Which assets count: held, asked for, or in an auction (get_auction, line 411), lines 561, 390-420
    Note over D: Only requests in BRINGS [0, 2, 5, 9] and no flash loan: judge nothing, lines 64, 564, 570
    loop every asset that counts, lines 569-594
        D->>E: check(pool, asset) line 458
        E->>F: read the rounds and the second sources (firebreak-policy lib.rs 290-292)
        E-->>D: Check with tripped, reason, refs_used, current
        D->>P: the pool's own oracle: lastprice, decimals, lines 474-479
        D->>F: worst-price build only: prices(records + 1), lines 491-504, 575-579
    end
    alt a price does not pass (judge, lines 455-486)
        D->>P: submit with the pool still CLOSED, line 583
        Note over P: Passes only if it ends without debt
        D-->>B: Done (line 584), or event Refused and Outcome Refused(asset, why), lines 586-592
        Note over B,P: The transaction SUCCEEDS. Nothing was lent.
    else every price passes
        D->>P: update_pool(min_collateral = normal) OPEN, line 596
        Note over D,P: AUTH 2: the lock is the pool's admin and calls as the direct invoker
        D->>P: submit(from, spender, to, requests) line 597
        Note over B,P: AUTH 3: the pool asks for from's signature again. It must cover this nested call (test a_signature_covers_exactly_one_request)
        P->>B: tokens to "to"
        D->>P: update_pool(min_collateral = CLOSED) CLOSED, line 602
        Note over D: After the pool: Unjudged 607-609, FillAlone 610-616, hourly ceiling 617-626 and 638-649, NotCovered 627-632
        D-->>B: Done, line 633
    end
    Note over B,P: A pool error (line 599) or any lock error after line 596 fails the whole transaction. The opening, the payout and the closing are all undone.
```

Three things the diagram makes plain:

- **The price is judged before the pool opens.** The pool is open only between lines 596 and 602, inside one call. Soroban refuses a call back into a contract that is still running, so nothing else can reach the pool while it is open ([above](#how-it-works)).
- **A refused price is not a failed transaction.** It returns `Refused`, publishes an event and lends nothing (lines 580-592). What rolls back is everything that fails *after* the pool was opened: the pool's own error, `Unjudged`, `FillAlone`, `OverCeiling`, and `NotCovered` in the default build.
- **The signature covers exactly one request.** The test [`a_signature_covers_exactly_one_request`](../contracts/firebreak-door/src/test/blend.rs) shows it is worth nothing for another amount, another receiver, a second time, or without the pool's call nested inside the lock's.

### The same false price, five ways

The example is [22 February 2026](DETAILS.md#the-incident-22-feb-2026-utc): a false USTRY price of 106.74, refused once by the pool's own price check and accepted when it was published again, then three loans in 217 seconds, $10.87M. "Simulated" means our own pools on Blend's real pool code, not a network.

| | When it acts | What authority it needs | The gap it leaves | Do exits stay open? |
|---|---|---|---|---|
| **Replace the feed** (a guarded feed of two sources, built by us only for [the comparison](WHY-NOT-A-FEED.md)) | When the pool reads a price, in the borrower's transaction: it gives no price | Whoever opens the pool names the feed. A Blend pool keeps its feed, so an open pool can't switch | Simulated February: $0. Both sources wrong for 10 minutes: $11.30M. A silent source stops new liquidations, for 55 to 60 minutes of a silent hour in that test | Deposits, repayments and leaving without debt: yes. Saving a loan in liquidation needs full repayment while there is no price |
| **A monitor that alerts** ([ALERTS.md](ALERTS.md)) | After the round is on the ledger. It looks every 20 seconds, the feed has a round every 5 minutes | None | It moves no money and stops nothing. How fast a person acts on an alert: not measured. On 22 Feb, new loans stopped 71 minutes after the last one | Unchanged |
| **The guardian's asynchronous freeze** ([SPEC.md](SPEC.md)) | In a separate `trigger` transaction, sent by anybody after the bad price | The guardian must be the pool's admin, or own its status-admin contract | Replay: a freeze within 327 s of the first bad round blocks all $10.87M, from 545 s none. Testnet races: a prepared attacker won 26 of 40 one-against-one ([RACE.md](RACE.md)) | Withdrawals and repayments: yes. People in debt can also take collateral out at the false price ([test](HOW-TO-BEAT-FIREBREAK.md#take-money-out-during-a-freeze)). A borrower can't cancel a liquidation of their own loan during a stop |
| **The pool's own limits** (its price check, collateral factors, status) | In the borrower's transaction, at the pool | Already in place. A status change needs the admin, or Blend's backstop rule | The price check refused the false price for one round, then accepted it 5 minutes later. The factors limit each loan against the price, so a false price passes them. Per-hour outflow limit at the pool: not measured | Yes |
| **The lock's synchronous decision** | In the borrower's transaction, before the pool pays | The pool's full admin role. At a status-only admin it needs [the switch](SWITCH.md), and collateral can still leave | Simulated February: no loan, but a false liquidation took $40,000 from a sleeping borrower. Both sources wrong for two hours: $1.34M, held by the hourly ceiling | Deposits, repayments, leaving without debt and ending one's own liquidation: yes, at any price. Borrowing, and withdrawing collateral while in debt (also in step with a repayment): no, while a price is refused |

### Reason codes: 7 and 4

Two different numbers, in two contracts.

- **7 is the engine's wire code.** `check` in the policy engine returns `reason` as a `u32`. 0 to 6 are `Reason` in [`firebreak-core/src/decide.rs`](../contracts/firebreak-core/src/decide.rs) (lines 59-69), where only 0 means normal. 7 is added by the engine itself, `NO_REFERENCE` ([`firebreak-policy/src/types.rs`](../contracts/firebreak-policy/src/types.rs) lines 88-89): the price fits its history, the policy has `require_ref` on, and no second source was fresh (`no_reference`, [`firebreak-policy/src/lib.rs`](../contracts/firebreak-policy/src/lib.rs) lines 139-141, set at 293-300). There is one engine build. The emergency stop never shows a 7: its `trigger` fails with `EvidenceUnusable` (error 12) instead (lines 344-348).
- **4 is the lock's reason `NoSecondSource`** (`Why`, lib.rs lines 121-123). The lock copies the 7 as `NO_REFERENCE` (lines 53-54) and turns it into 4. It also gives 4 when the engine says 0 but used no second source, which happens when `require_ref` is off (lines 466-469). Both lock builds, the default with the worst-price rule and `--no-default-features`, have the same `Why` and the same `judge`.
- **Not to be mixed up with:** `Reason` 4 in the core is `ShortHistory`, the lock's error 4 is `AlreadyClosed`, its error 7 is `Unjudged`, and the engine's error 7 is `NotRecovered`.

**In a transaction result.** A refusal is a successful transaction. Its return value is `Outcome::Refused(asset, why)`, which reads as `["Refused", <asset address>, 4]` once decoded ([`scripts/door-lib.ts`](../scripts/door-lib.ts) lines 166-170). The lock also publishes a `Refused` event with `from` and `asset` among its topics and `why` as data (lib.rs lines 139-147, 586-591). Errors are different: they fail the transaction, and Blend's own `parseError` gives the lock's errors wrong names ([above](#for-an-app)).

### What is still at risk

- **When the whole history is wrong.** The lock compares the newest price with the rounds before it and with a second source. If whoever controls the first feed fakes all its stored rounds and the second source agrees, the price passes, and the worst-price rule takes its range from those same false rounds (lines 491-504). Then only the hourly ceiling is left, and over many hours it adds up ([WORST-PRICE.md](WORST-PRICE.md#what-it-doesnt-stop)).
- **A real hard move.** A true crash looks like an attack. While the price is refused, people in debt who hold or owe that asset can't borrow more or take collateral out without repaying. With `require_ref` on, that lasts until both sources agree, which can be the same round. With it off, 50 minutes after the first round at the new price ([above](#when-a-price-really-crashes)).
- **Liquidations.** Starting one is the pool's own call, at the pool's price, and the lock never sees it. A liquidator who fills and repays in the same request goes through, at any price: Blend lets it past the closed pool because it ends without debt (line 583). A liquidator who keeps the debt goes through the lock. In a real crash it passes when every second source is fresh and agrees with the price; the debt must still be covered at the worst of the last 20 prices, and it counts against the ceiling like a loan. A pushed price that a second source contradicts is refused. The backstop's sales also run straight at the pool.
- **The one owner key.** `give_back(to)` asks no price, no feed and no engine (lines 276-283). One signature from the owner puts the owner's `min_collateral` back at once and offers the pool to any address. The same key raises a ceiling with `set_rule`. There is no upgrade and no call that changes the owner, so a lost key means nobody can take the pool back. Use an account with several signers.
