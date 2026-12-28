# The lock

**A separate, optional product,** not part of the emergency stop. It has not been audited, and no mainnet pool uses it. [The long version of this page](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/DOOR.md) has every example and transaction, as of 28 December 2026.

**In one sentence:** in a pool with the lock, nobody can borrow, or withdraw collateral while in debt, unless the prices are checked in the same transaction, and no bot has to run for that check. It does not see liquidations ([limits](#limits)).

**For a pool whose owners can only set its status,** like Fixed v2.1, [a second small contract](#a-pool-whose-admin-can-only-set-the-status) goes in between. New loans then need the lock as well, but collateral can still leave at a false price.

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
| Take over a debt from a liquidation and keep it | Refused | Only if the prices pass, and it counts like a loan |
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

Then liquidations matter most, and liquidators don't need the lock. In our test USTRY falls 20% in one round, for real. A stranger starts the liquidation of a loan of 600 USDC at the pool. Fifteen minutes later a liquidator takes over 360 USDC, pays it back in the same request and leaves with 468 USTRY worth $374, while the lock still refuses USTRY's price. Of the 26 [real fills](../eval/real-loans/liquidations.csv) in the ten days above, 24 worked this way. The other two kept the debt, 266 XLM and 12 USDC at most, and would have needed the lock.

Who can't act in that moment, if they hold or owe the asset that crashed:

- people in debt who want to borrow more, or to take collateral out without paying everything back
- liquidators who want to keep the debt they take over, or who already have a debt in this pool

People whose loan is being liquidated can act: more collateral or a smaller debt ends the liquidation at any price, through the lock, if the pool then finds the loan covered.

How long it lasts: with `require_ref` on, until both sources agree, which can be in the same round. With it off, 50 minutes after the first round at the new price, and a price that keeps moving starts the wait again. If the second source goes silent, until it answers or the owner changes the policy.

## Open a pool with the lock

**If you are about to open one, start with [one page for you](NEW-POOL.md).** One command opens a new Blend pool with the lock in charge on Stellar's test network, with new wallets and no key of ours, and then tries it. It puts in the build with the worst-price rule (sha256 `3e0ff529…`) and stops if the network doesn't have that code. You need Node 22.18 or newer.

```sh
npm ci --prefix packages/sdk
node scripts/new-pool.ts               # 42 transactions, about 5 minutes, 1.4 test XLM in fees
node scripts/new-pool.ts --with-feed   # the same with a guarded price feed as the pool's own price
node scripts/new-pool.ts attack        # tries the lock of that pool again. 1 to 2 minutes
node scripts/new-pool.ts leave         # opens another pool, and its owner takes it back. 4 to 6 minutes
node scripts/new-pool.ts --plan        # sends nothing: the 22 calls for the main network, with who signs each
```

[A run of ours](https://stellar.expert/explorer/testnet/contract/CCH5UR4GZBSI6UIP6SV22RIKPOEE5DDWU2WPCO66LGUQMGIJPNEMBHLA) on 28 December 2026, with 153 XLM as collateral each time:

| Price of an XLM | Loan | Straight to the pool | Through the lock |
|---|---|---|---|
| $1.057, the normal one | 10 sUSDC | [Refused](https://stellar.expert/explorer/testnet/tx/1f5886001093f5afbefad7ae995f167eeb93178d1a214875e2918d99a276e271) | [Lent](https://stellar.expert/explorer/testnet/tx/88b26337f98737b16f3a29f5d362111b7c85ff6919b34811ca18e1b7616bf4a1) |
| $106.74 at the pool's own source, a false one | 1,000 sUSDC | [Refused](https://stellar.expert/explorer/testnet/tx/3d9e3d63235146a21f4f1ad2b86e5e58cbd8e789d93135d0c7a523462756402b) | [Refused](https://stellar.expert/explorer/testnet/tx/8348bd459b4512950a6a91008ea0666f7840e3f55d76ca3d38ad7a051d78e257): `Abnormal` |
| $106.74 at all three sources, for one round | 1,000 sUSDC | Not tried | [Refused](https://stellar.expert/explorer/testnet/tx/46e394dadbdf38f02891765e8defa7dae99e8dae87550d10b8d5ac78ee47d6f8): `NotCovered`, error 8 |

**If every price source lies,** it held in our test, with a complete price history, until every price had been false for 95 minutes. It can give way sooner when a price has been missing for long, or right after a real, hard price move. Then only its limit per hour is left. [Both cases side by side](TEST-YOUR-POOL.md).

Real there: the code of Blend's pool, factory and insurance fund, [the same files as on the main network](../vendor/README.md), and our lock and engine. Stand-ins: our own copies of factory and fund, the money, and all price sources and prices. `--with-feed` adds [our own unaudited test feed](../contracts/fixtures/guarded-feed/src/lib.rs), which gives a price only if two of three sources agree. The false price stops honest loans there too while it lasts, because the lock judges the first source. [What each of the two adds](WHY-NOT-A-FEED.md). The addresses go to `deployments/new-pool.json`, and no key is kept.

`--plan my-pool.json` takes your own copy of `examples/new-pool.json`, which holds the accounts, price sources, ceilings and Blend's loan rules. We copied the loan rules from Fixed v2.1 and made the ceilings up. **We have never sent these calls on the main network.** What we found there on 27 December 2026:

- **The insurance is the big cost.** Blend opens a pool when its insurance fund (the backstop) holds enough: 474 shares of an exchange pool then, about $3,200 ([balances](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/packages/census/snapshots/census-2026-12-27.md#backstops)). It pays when the pool loses money. You get shares back 17 days after you ask. If too few are left, or 30% are asked back, anybody can stop the pool's loans.
- **Take the factory of Fixed v2.1,** as the example does. The fund of Blend's older one, `CDSYOAVX...R23G4QSU`, takes shares of an exchange pool that held 11 BLND and 2 cents.
- **The three price sources come from different operators:** Reflector's exchange feed, RedStone and Chainlink. We checked the first two at 13,691 rounds from 10 November to 27 December 2026, and the lock's price check would have allowed 13,675 of them, for all three assets ([how](../eval/second-sources/README.md#a-new-pool)). At the other 16 some earlier prices were missing. [Where the numbers come from](../eval/second-sources/README.md#the-numbers-we-propose), and [what is weak about these sources](../eval/second-sources/README.md#what-is-weak-about-it).
- **Storing the code costs rent,** [about 130 XLM a year ($15)](INSTALL.md#what-it-costs) for the engine. The lock's file is a quarter smaller. All pools share the code.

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

- It doesn't find a lock behind [the switch](#a-pool-whose-admin-can-only-set-the-status), so it doesn't help at Fixed v2.1 or BLNT Fixed.
- It doesn't help contracts that borrow, or wallets that build loans.
- We tried false locks against it only in unit tests, not on a network.
- It isn't on npm. Nobody at Blend asked for it or has reviewed it.

**Without the library it took 120 added lines in 5 files,** on a copy of Blend's app of 10 December 2026, and [all 20 steps passed](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52173912711) with a program as the user and a stand-in for the wallet. With only the address changed, the loan form was still loading after 45 seconds. [The change and the run](../examples/blend-ui/README.md). We have not tried real wallets, phones or the auction form.

## A pool whose admin can only set the status

Of the 15 opened pools we found on Blend and its forks, two allowed borrowing on 27 December 2026: Fixed v2.1 and BLNT Fixed. In both, the admin is a small contract, the **status admin**, that can only set whether the pool lends. Nobody there can change `min_collateral`, so the lock can't be installed by itself.

The **switch**, [`contracts/firebreak-switch`](../contracts/firebreak-switch/src/lib.rs), becomes the owner of the status admin and stands between the lock and the pool. The lock takes it for a pool, so the lock's code is the same file, to the byte. When the lock closes, the switch sets a status in which Blend refuses every new loan. For each request that the lock allows, it opens the pool and closes it again, in the same transaction.

**It stops less than the lock alone.** It can't stop people in debt from taking collateral out at a false price. The lenders can then lose what those people owe, also debt that was built up through the lock at good prices. [The ceiling](#the-ceiling) is no limit for that loss: it only slows down how fast debt can be built up, so after some hours several ceilings may be owed.

It has not been audited, it runs on the test network only, and nobody uses it. Nobody at Fixed v2.1 or BLNT Fixed has agreed to it or asked for it.

The owners choose the status of the closed pool: 2, which Blend calls "on ice", or 4, "frozen".

| Request | Straight to the pool on ice | Straight to the frozen pool | Through the lock |
|---|---|---|---|
| Borrow, or take a flash loan, also if it is repaid at once | Refused | Refused | Only if the prices pass |
| Deposit, add collateral | Works | Refused | Works, at any price |
| Repay, withdraw a deposit, leave without a debt | Works | Works | Works, at any price |
| Cancel a liquidation of your own loan | Refused | Refused | Works, at any price, if the pool then finds the loan covered |
| Start a liquidation, or take one over | Works | Works | Not needed |
| **Withdraw collateral while in debt** | **Works, also at a false price** | **Works, also at a false price** | **Works, also at a false price** |

While a price is refused, send as two requests what puts money in and takes money out.

**Which of the two?** On ice, an app that only takes deposits needs no change. But Blend's own rule can lift status 2 when most of those who insure the pool queue to leave, and somebody with enough money can bring that about. Then the pool lends without the lock and its ceiling until somebody calls `close`, which anybody can. Frozen, only the switch can open the pool, and every app has to call the lock for deposits, too. **For a pool with much more to lend than its insurance holds, we recommend frozen.**

### In and out

Deploying the contracts needs no right at the pool. The pool's owners sign the rest:

1. A policy at the engine, filed under the switch's address, and a rule at the lock for each asset, as [above](#for-the-pools-owner).
2. `hand_over` at the switch, with the lock's address. It fails unless the status admin and the lock are the owners' own.
3. `install` at the lock. The pool is closed.

With three assets that makes 8 calls, each with 4 of 7 signatures at Fixed v2.1. **The way out is one call,** `give_back` at the lock: the owners have the status admin again, and the pool gets the status they last chose. It asks no price, and also works while Blend refuses to open the pool.

While the lock is in charge, `set_status` at the lock is the owners' own stop: 2 and 4 hold through every request, and 0 ends them. `set_closed_status` at the switch changes where the closed pool rests. On the code of Precept's pools nothing leads out of status 4, so a switch there must rest at 2. The lock's other admin functions fail.

**To replace a lock here,** call `set_status(4)` at the old lock, then `give_back`, `hand_over` to the new lock, `install`, and `set_status(0)` there. If the old lock gives the pool straight to the new one, `set_closed_status` works for nobody until the owners have the pool back. New owners of a pool start with `hand_over` as well.

An app finds the lock like this: the pool's admin is the status admin, whose `get_owner` names the switch, whose `get_admin` names the lock. Check the code of all three. The switch's is sha256 `0ac9700246d7326e366e81c35fe4975716465bff3720c3fedc10160d6c078b51`. Whether the lock lends is in `owners_status` at the switch: 0 means yes, 3 leaves it to Blend's own rule.

### What the switch leaves open

Each has a test, in [`limits.rs`](../contracts/firebreak-switch/src/test/limits.rs) or [`owners.rs`](../contracts/firebreak-switch/src/test/owners.rs).

- **Collateral can still leave at a false price,** straight at the pool and through the lock. The lenders can lose everything that person owes by then (test `the_ceiling_limits_debt_by_the_hour_not_in_total`). In our test somebody owes 600 USDC against 1,000 USTRY, takes 990 out at 100 times the true price, and 590 dollars of the debt are lost. On the test network somebody who owed 100 took [75 of 153 XLM](https://stellar.expert/explorer/testnet/tx/22afc3a18155221133a864e61d705b907412e2a27cdd862a523af6aab3554588) straight at the pool and [75 more](https://stellar.expert/explorer/testnet/tx/adc6e9495451fd9c0452a5be289e3393a8677dce6e93d62dcf2b9b4ae55bf7e5) through the lock, and 96.83 of the debt had no cover left. The same false price buys no new loan. Without the lock it bought one of 60,000 USDC in the same test.
- **Liquidations stay open,** also at a false price, as with the lock alone. The borrower can repay or add collateral and cancel, in one request through the lock. While a price is false and high, a borrower can also cancel a liquidation that was right, as in every Blend pool.
- **A loan that is repaid in the same request needs a good price, too.** That also stops a liquidator who wants to pay with a flash loan from the same pool.
- **Blend can refuse to open the pool, or to put it on ice,** when many of those who insure it want to leave. If it doesn't open, the lock lends nothing. If a pool on ice can't be closed again, no request gets through the lock at all, not even a repayment, while repaying and withdrawing go on straight at the pool. The owners end that with `set_closed_status(4)`.
- **Blend's own page and other apps can't lend from such a pool** until they call the lock. If it is frozen, they can't take deposits either.
- **It excludes the emergency stop.** Both need to own the status admin.
- **The status admin has to serve this pool alone,** or the owners of a second pool behind it could no longer stop that one. It keeps no list, so its owners have to know. At Fixed v2.1 and BLNT Fixed we found no second pool ([our reading of 28 December](../packages/census/demand/demand-2026-12-28.json), `now.admin`).
- What is said below about prices, the ceiling, the engine and lost keys holds here, too. Debt that somebody takes over from a liquidation or buys from the insurance fund doesn't count for the ceiling here. No new money leaves the pool that way.

### Costs and checks

One request that deposits, borrows two assets and takes collateral out, and a deposit at a price that doesn't pass, on a frozen pool. Built contract files with light price feeds of ours, not a network:

| Per transaction | Paid | Refused | Deposit at a bad price | Mainnet allows |
|---|---|---|---|---|
| Instructions | 33.9 million | 15.3 million | 11.9 million | 400 million |
| Memory | 11.3 MB | 7.9 MB | 7.3 MB | 41.9 MB |
| Ledger entries, read and written | 67 | 26 | 27 | 400 |
| Written among them | 16 | 2 | 7 | 200 |

With the real price contracts, on [copies of the two pools](REHEARSAL.md), one loan took up to 26.7 MB and 74.7 million instructions. The heaviest real transaction, with everything else in it, would need 35.5 MB and 122.7 million.

**On the test network** we recorded the whole story on 27 December 2026, on a pool of our own built like Fixed v2.1, with 4 of 7 signatures and test prices and coins: 37 steps in [`testnet-switch.json`](../deployments/testnet-switch.json). At one false price, February's second loan, 1,000.2 test dollars, was [paid](https://stellar.expert/explorer/testnet/tx/504af984c75031c4c14d72e39d3a8293efce2c29a3cf12e5ea8511d9bf8e768c) before the switch came. After that the pool [refused it](https://stellar.expert/explorer/testnet/tx/1791bd7f0f501c130f033a604614318c6ecae0327e7e8f34f36abd0f292774de), and so [did the lock](https://stellar.expert/explorer/testnet/tx/03cdf0c67a6f34cfdddb93de13750b14bc2ea6565b3112a83545dc2df2017781).

**The same on a copy of BLNT Fixed's published code,** set up by us, not that pool: 40 steps in [`testnet-switch-blnt.json`](../deployments/testnet-switch-blnt.json). Its price contract held the first false round back and let the second through, and the pool [paid](https://stellar.expert/explorer/testnet/tx/f5747d1d369281f85b053662a0dd5a6ea06d73ba774bf7612903ebbd87b81acc). With the lock in charge the pool [refused](https://stellar.expert/explorer/testnet/tx/a1c7783763a13c606fffe565f8f7f35e668f3443252ec1944b4ae54918c849fa), and so [did the lock](https://stellar.expert/explorer/testnet/tx/2dfe4b5511a4453bb505f45f45da20ba9cdaa468323a4273d46114f3c74da7b6). Collateral could still leave at the false price.

A loan of 10 test dollars cost 0.0112 XLM and 4.8 million instructions at the [plain pool](https://stellar.expert/explorer/testnet/tx/e1e96e059dbfa61c4f52ad76c5732ef8c9aedadb34a46bb8ce637d9d362b129e), and 0.0131 XLM and 31.2 million through [lock and switch](https://stellar.expert/explorer/testnet/tx/6f7bdf55269f4b94d6187f103bb4d404c3eb34d1e7df6e3e64900a84087b8cf4).

`cargo test -p firebreak-switch` runs its tests. We put [39 mistakes into the switch](../scripts/mutants/README.md), one at a time, and a test noticed each one. We chose them ourselves, so this says nothing about mistakes we didn't think of.

## Which opened pool can take what

The 15 opened pools we found on 27 December 2026. We read the admins' rights from the function lists of their contracts and tested the pools' code on our own copies. We tried nothing on a real pool, and no owner has agreed to the lock or was asked to install it.

| Pools | Pool code | The lock alone | The lock with the switch |
|---|---|---|---|
| **Fixed v2.1, lends today** | Blend v2 | No. Its admin can only set the status | **Yes, for new loans** |
| **BLNT Fixed, lends today** | BLNT V3 | No, for the same reason | **Yes, for new loans** |
| YieldBloxV2, Orbit, Forex, Etherfuse, Spectra PTs | Blend v2 | Yes | Not needed |
| YieldBlent | BLNT V3 | Yes | Not needed |
| Precept deJAAA, USPC, XLM | Precept | No. This code refuses `update_pool` to everybody | Yes, for new loans, if the pool rests on ice (2). But the owners would first have to give up every other right at the pool, for good. We don't recommend that |
| Precept deJAAA (old), earnUSDC, XLM (old) | Precept | No | No. They are at status 4, and [on this code nothing leads out of it](https://github.com/Templar-Protocol/precept/blob/d819beb432d196b09b4410864fba408999cb8ae3/docs/emergency-runbooks/blend/02-blend-pool-admins.md#L77-L82) |
| FixedV2 | Blend v2 | No. Its admin can't change anything any more | No |

"Yes" means that the pool's code and its admin's rights allow it. It says nothing about second price sources, which every asset needs.

What we tested on each code ([GitHub's run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52195879232)), with stand-ins for feeds and tokens:

| Pool code | Opened pools | Tests of the switch with the lock | One request, straight at the pool | The same through switch and lock |
|---|---|---|---|---|
| Blend v2 | 7 | 60 of 60 | 6.6 million instructions | 33.9 million |
| BLNT V3 | 2 | 59 of 60. One is left out, see below | 13.1 million | 62.4 million |
| Precept | 6 | 10 of the 10 written for this code. The other 60 don't run on it | 7.0 million | 34.3 million |

- **The one left out on BLNT V3** is `the_emergency_stop_and_the_door_exclude_each_other`. Our emergency stop accepts one exact build of the status admin, and BLNT Fixed has another. The run is green because [`second-pool.yml`](../.github/workflows/second-pool.yml) leaves this test out by name.
- **The lock alone on BLNT V3's code** passed all 83 of its tests, with our feed and with the price contract of BLNT Fixed in between. One answer differs there: when the true price comes back after hours of a bad one, loans go on one round later. If that contract hands on an older price and the second source is just as late, a price up to ten minutes old passes, as at every pool with the lock ([test](../contracts/firebreak-door/src/test/prices.rs)).
- **BLNT Fixed's price contract** gives no price in the first round after a jump of more than 20% (60% for XLM), with or without the lock. If the next round says the same, the pool takes the price.
- **Nothing ran on Precept's code on a network.**

## Limits

- **By itself it needs the full admin role.** We found no large open mainnet pool that could install it that way today. At Fixed v2.1 it takes [the switch](#a-pool-whose-admin-can-only-set-the-status), and stops less.
- **It excludes the emergency stop.** Both need to be the pool's admin.
- **Liquidations at a bad price stay open.** Anybody can start one straight at the pool, and Blend has no setting that stops it. The borrower can end it at any price with more collateral or a smaller debt, but has to send that through the lock. In an earlier version one wrong source was enough to keep them from it, until the liquidation gave their collateral away for nothing ([test](../contracts/firebreak-door/src/test/attacks.rs) `a_liquidation_ends_at_any_price_as_without_the_door`).
- **At a false high price a borrower can end a liquidation that was right,** as at every Blend pool. That price buys no loan, and anybody can start it again (test `a_false_high_price_ends_a_right_liquidation`).
- **The lock does not see liquidations.** The longer nobody bids, the less the bidder pays, down to nothing after 400 ledgers, about 33 minutes. So the pool still needs somebody who bids, as every Blend pool does. Debt that is left over goes to the backstop.
- **The pool's insurance fund (the backstop) sells bad debts and interest at the pool's own price, straight at the pool.** A false price can make it sell at a loss. The lock doesn't stop that, and Blend has no setting that does.
- **If the lock breaks, borrowers must repay in full to leave or to end a liquidation,** until the owner calls `give_back`. When a price source goes silent, that holds for leaving.
- **If the owner's key is lost, nobody can take the pool back.** Use an account with several signers.
- **It is only as good as the two sources.** Two feeds that are wrong together pass. Then only the ceiling is left. In [our test with the real price contracts](../eval/second-sources/README.md#a-feed-that-climbs-and-two-that-climb-together) both climb by 10% a round, and the lock pays from the fourth round on for XLM, up to the ceiling, and two hours later the same again.
- **Whoever controls the first source can fake its history.** Then, if the second source agrees, the lock pays at once.
- **With two or more of the 19 earlier prices missing it lends nothing,** at the setting we recommend. [What such a gap means](WORST-PRICE.md#rounds-that-are-missing).
- **Whoever moves only one of the two sources stops loans.** People in debt who touch that asset can't borrow or take collateral out for as long as the two disagree. Deposits, repayments, ending one's own liquidation and leaving without a debt go on.
- **Eight assets at most.** The engine holds eight policies per pool, and the lock refuses an asset without one. Eight in one request fit into a transaction with our light test feeds. We haven't measured that with real price contracts. People in debt who hold a ninth asset as collateral can only leave by paying everything back.
- **Whoever sets the pool up can choose badly, and the contracts don't stop it.** Only our tools look: `new-pool.ts --plan` refuses both settings below, the first unless you add `--accept-short-history`. `pool-test.ts` refuses the second and warns about the first. Whoever calls the contracts without these tools gets no warning.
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

One request that deposits, borrows two assets and takes collateral out, in a pool with three assets. Built contract files with light price feeds of ours, not a network. Limits read from mainnet on 27 December 2026. Real price contracts need more, [up to 26.7 MB with the switch](#costs-and-checks).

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

One test makes random calls and checks after each that the number reads closed, that nobody in debt borrowed or withdrew collateral at an abnormal price, and that no hour went above the ceiling. We also put 61 mistakes into the lock, one at a time, and a test caught each one in [the run of 27 December](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52168311204). The lock's code has changed since, and the count is being repeated. Some got past our first tests, so we added tests ([how each was noticed](../scripts/mutants/README.md)).

The same tests on the built contract files:

```sh
stellar contract build --locked --package firebreak-door --out-dir <folder>
cp deployments/wasm/firebreak_policy.wasm deployments/wasm/thin_market_oracle.wasm <folder>
FIREBREAK_WASM_DIR=<absolute folder> cargo test -p firebreak-door
```
