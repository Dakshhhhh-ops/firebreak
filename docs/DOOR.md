# The lock

**A separate, optional product.** It is not part of the emergency stop. The stop never holds back a withdrawal. The lock does: in a pool that uses it, people in debt need this contract to withdraw collateral. It has not been audited, and no mainnet pool uses it.

**What it does, in one sentence:** in a pool with the lock, nobody can borrow, or withdraw collateral while in debt, unless the prices are checked in the same transaction, and no bot has to run for that check. It does not see liquidations ([limits](#limits)).

**For a pool whose owners can only set its status,** like Fixed v2.1, there is [a second small contract](#a-pool-whose-admin-can-only-set-the-status) that goes in between. New loans then need the lock as well, but collateral can still leave at a false price.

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

**If you are about to open one, start with [one page for you](NEW-POOL.md):** what to decide, what it costs, and when a better price feed is enough.

One command opens a new Blend pool with the lock in charge, on Stellar's test network. It puts in the build with the worst-price rule (sha256 `3e0ff529…`), asks the network whether that code is there, and stops if it isn't. Then it tries the lock. It makes its own wallets and needs no key of ours. You need Node 22.18 or newer.

```sh
npm ci --prefix packages/sdk
node scripts/new-pool.ts          # 42 transactions, about 5 minutes, 1.4 test XLM in fees
node scripts/new-pool.ts --with-feed   # the same with a guarded price feed as the pool's own price, see below
node scripts/new-pool.ts attack   # tries the door of that pool again, with new wallets. 1 to 2 minutes
node scripts/new-pool.ts leave    # opens another pool, and its owner takes it back from the door. 4 to 6 minutes
```

It prints each transaction with its link. [A run of ours](https://stellar.expert/explorer/testnet/contract/CCH5UR4GZBSI6UIP6SV22RIKPOEE5DDWU2WPCO66LGUQMGIJPNEMBHLA) on 28 December 2026 ended with these five requests, each with 153 XLM as collateral:

| Price of an XLM | Loan | Straight to the pool | Through the lock |
|---|---|---|---|
| $1.057, the normal one | 10 sUSDC | [Refused](https://stellar.expert/explorer/testnet/tx/1f5886001093f5afbefad7ae995f167eeb93178d1a214875e2918d99a276e271) | [Lent](https://stellar.expert/explorer/testnet/tx/88b26337f98737b16f3a29f5d362111b7c85ff6919b34811ca18e1b7616bf4a1) |
| $106.74 at the pool's own source, a false one | 1,000 sUSDC | [Refused](https://stellar.expert/explorer/testnet/tx/3d9e3d63235146a21f4f1ad2b86e5e58cbd8e789d93135d0c7a523462756402b) | [Refused](https://stellar.expert/explorer/testnet/tx/8348bd459b4512950a6a91008ea0666f7840e3f55d76ca3d38ad7a051d78e257): `Abnormal` |
| $106.74 at all three sources, for one round | 1,000 sUSDC | Not tried | [Refused](https://stellar.expert/explorer/testnet/tx/46e394dadbdf38f02891765e8defa7dae99e8dae87550d10b8d5ac78ee47d6f8): `NotCovered`, error 8 |

If every price source lies, it held in our test, with a complete price history, until every price had been false for 95 minutes. It can give way sooner when a price has been missing for long, or right after a real, hard price move. Then only its limit per hour is left. [Both cases side by side](TEST-YOUR-POOL.md).

- **Real:** the code of Blend's pool, pool factory and insurance fund, [the same files as on the main network](../vendor/README.md), and our lock and policy engine.
- **Stand-ins:** our own copies of that factory and fund, the exchange pool whose shares the fund takes, the money, all three price sources and the prices. Those are USTRY's from [February's attack](DETAILS.md#the-incident-22-feb-2026-utc).

**With a guarded feed as well.** `--with-feed` gives the new pool another price of its own: a feed that reads three sources and gives a price only if two agree. It is [our own test version](../contracts/fixtures/guarded-feed/src/lib.rs), nobody has audited it, and the script uses it on the test network only. Then the lock judges the first source, because the feed keeps no older prices, and compares the pool's price with it. [Our run](https://stellar.expert/explorer/testnet/contract/CAWB6ABOFBV3HVDKG2MSXBMHW7K2HJ4DO7N5AB2H3FWHBVMBIW7IQY2M) of 28 December 2026 took 43 transactions, and one more to take the pool back from the lock, with 153 XLM as collateral each time:

| Price of an XLM at the first source | Loan | Straight to the pool | Through the lock |
|---|---|---|---|
| $1.057, the normal one | 10 sUSDC | [Refused](https://stellar.expert/explorer/testnet/tx/f24285bbd9faf2f19f994679e22453f42b61c1f69a2c1a40acf8556f856613ce) | [Lent](https://stellar.expert/explorer/testnet/tx/6995565f21750ec3c48909fd1f8c7ca601e23f5c1baa680107711855d4324b38) |
| $106.74, a false one | 1,000 sUSDC | [Refused](https://stellar.expert/explorer/testnet/tx/3c5ee54ec50144e897908ab787991d811c8a6e6da5ebf00b59490f20d90b713b) by Blend itself: the feed still says $1.057, so the collateral is worth too little (error 1205) | [Refused](https://stellar.expert/explorer/testnet/tx/60b9e6f108e4078085f341e0c8e1351ae1e74c223ebb4a970f9bf61318e98b3f): `Abnormal` |
| $106.74, and at the two other sources as well, for one round | 1,000 sUSDC | Not tried | [Refused](https://stellar.expert/explorer/testnet/tx/7deac314849c31d54249346fe7d0581059053be96e24581056a75c06882f4dd3): `NotCovered`, error 8 |

The false price stops honest loans too while it lasts, because the lock judges that one source. [What each of the two adds](WHY-NOT-A-FEED.md).

The addresses go to `deployments/new-pool.json`. No key is kept, so nobody can give orders to that pool later.

**For the main network, `--plan` lists the calls** a real owner would make, in order, with who signs each one and every argument. It sends nothing:

```sh
node scripts/new-pool.ts --plan                # examples/new-pool.json, a pool with XLM, USDC and EURC
node scripts/new-pool.ts --plan my-pool.json   # your own copy of that file. It refuses two settings that the contracts take, see Limits
```

The example has 22 calls: 15 by the owner, one by whoever pays the insurance, and six that anyone may send. Nobody can borrow before the last one, and by then the lock is in charge. The test run makes the same calls in the same order, but for XLM and USDC only, and it skips an upload if the network has the code already.

The file holds your accounts, the pool's price source, and for each asset one to four second price sources, how strict the lock is with its price, an hourly ceiling and Blend's loan rules, in Blend's names and units. We copied the loan rules from Fixed v2.1 and made the ceilings up. [Choose your own](#for-the-pools-owner). `min_collateral` is $5, written with the 14 decimals of this price source. For a source with other decimals, change it.

What we found on the main network on 27 December 2026:

- **The insurance is the big cost.** Blend opens a pool when its insurance fund (the backstop) [holds enough for it](https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/pool/status.rs#L129-L148). That was 474 shares of an exchange pool, which stand for 353,702 BLND and 640 USDC, about $3,200 together ([balances](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/packages/census/snapshots/census-2026-12-27.md#backstops)). The fund pays when the pool loses money. You get shares back [17 days](https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/backstop/src/constants.rs#L14) after you ask for them. If too few are left, or 30% are asked back, anybody can stop the pool's loans.
- **Take the factory of Fixed v2.1,** as the example does. Blend's older one, `CDSYOAVX...R23G4QSU`, runs the same code. But its fund takes shares of an exchange pool that [held 11 BLND and 2 cents](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/packages/census/snapshots/census-2026-12-27.md#backstops), and no pool we found there has enough insurance.
- **The three price sources in the example come from different operators:** Reflector's feed of Stellar's own exchange, RedStone and Chainlink. We checked the first two at 13,691 rounds from 10 November to 27 December 2026, and the lock's price check would have allowed 13,675 of them, for all three assets ([how](../eval/second-sources/README.md#a-new-pool)). At the other 16, about 80 minutes, some of the 18 earlier prices were missing. Chainlink can't help there, but can at rounds without RedStone, because one second source that agrees is enough. The numbers in the file [come from there too](../eval/second-sources/README.md#the-numbers-we-propose). [What is weak about these sources](../eval/second-sources/README.md#what-is-weak-about-it) is on the same page.
- **The code of our two contracts has to be uploaded, and its storage costs rent.** For the engine that is [about 130 XLM a year ($15)](INSTALL.md#what-it-costs). The lock's file is a quarter smaller. Anyone can pay, and all pools share the code.

We have never sent these calls on the main network.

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

**With [our library](../packages/adapter/README.md) it takes 8 added lines, and 4 go.** The library has 201 lines. It reads from the chain whether a pool has our lock, sends the loan there, and turns a refusal into an error with the reason. On the test network [all 19 steps passed](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52263800144): an honest loan was paid, and one at a false price was refused before signing.

- It doesn't find a lock behind [the switch](#a-pool-whose-admin-can-only-set-the-status), so it doesn't help at Fixed v2.1 or BLNT Fixed.
- It doesn't help contracts that borrow, or wallets that build loans.
- We tried false locks against it only in unit tests, not on a network.
- It isn't on npm. Nobody at Blend asked for it or has reviewed it.

**Without the library it took 120 added lines in 5 files,** 92 of them code. We changed a copy of [Blend's open-source app](https://github.com/blend-capital/blend-ui/tree/eea41c0cedc734ac23e7746c691b6633d9acd166) of 10 December 2026. With only the address changed, its loan form was still loading after 45 seconds. [The change, the run and pictures of the app as it is and changed](../examples/blend-ui/README.md).

On the test network a program played the user, with a stand-in for the wallet, and [all 20 steps passed](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52173912711). The changed app got an honest loan paid. At a false price it showed the lock's reason and left the button off. When the price turned false while the wallet was open, the transaction lent nothing, and the app said so.

We have not tried real wallets, phones or the auction form. Nobody at Blend asked for this change or has reviewed it.

## A pool whose admin can only set the status

Of the 15 opened pools we found on Blend and its forks, two allowed borrowing on 27 December 2026: Fixed v2.1 and BLNT Fixed. In both, the admin is a small contract, the **status admin**. All it can do is set the pool's status, which says whether the pool lends. Nobody there can change `min_collateral`, so the lock can't be installed by itself.

A second small contract, the **switch**, brings the lock's check of new loans to such a pool: [`contracts/firebreak-switch`](../contracts/firebreak-switch/src/lib.rs). It becomes the owner of the status admin and stands between the lock and the pool. The lock takes it for a pool, so the lock's code is the same file, to the byte. When the lock closes, the switch sets a status in which Blend refuses every new loan. For each request that the lock allows, it opens the pool and closes it again, in the same transaction. The borrower signs one call, as with the lock alone.

**It stops less than the lock alone.** On such a pool the lock checks every new loan. It can't stop people in debt from taking collateral out at a false price, because the status admin has no right that would. The lenders can then lose what those people owe, also debt that was built up through the lock at good prices. [The ceiling](#the-ceiling) is no limit for that loss. It only slows down how fast debt can be built up: for each asset by at most the ceiling in any 60 minutes, so after some hours several ceilings may be owed. On a pool whose admin has every right, the lock alone closes this, because collateral then needs it too. [More below](#what-the-switch-leaves-open).

This is the same lock, for pools that are already open. It has not been audited, it runs on the test network only, and nobody uses it. Nobody at Fixed v2.1 or BLNT Fixed has agreed to it or asked for it.

The owners choose the status of the closed pool: 2, which Blend calls "on ice", or 4, "frozen".

| Request | Straight to the pool on ice | Straight to the frozen pool | Through the lock |
|---|---|---|---|
| Borrow, or take a flash loan, also if it is repaid at once | Refused | Refused | Only if the prices pass |
| Deposit, add collateral | Works | Refused | Works, at any price |
| Repay, withdraw a deposit, leave without a debt | Works | Works | Works, at any price |
| Cancel a liquidation of your own loan | Refused | Refused | Works, at any price, if the pool then finds the loan covered. The same request may repay or add collateral |
| Start a liquidation, or take one over | Works | Works | Not needed |
| **Withdraw collateral while in debt** | **Works, also at a false price** | **Works, also at a false price** | **Works, also at a false price** |

While a price is refused, send as two requests what puts money in and takes money out. In one, a frozen pool refuses it if it holds a deposit or more collateral, and both refuse it if it cancels a liquidation.

**Which of the two?** On ice, everything but loans goes on straight at the pool, so an app that only takes deposits needs no change. But Blend's own rule can lift status 2 when most of those who insure the pool queue to leave, and somebody with enough money can bring that about. Then the pool lends without the lock, and without its ceiling, until somebody closes it. Anybody can, with one call of `close`, and the next request through the lock does it as well. Frozen, that rule changes nothing, and only the switch can open the pool. The price of it: every app has to call the lock for deposits, too. **For a pool with much more to lend than its insurance holds, we recommend frozen.**

### In and out

Deploying the engine, the switch and the lock needs no right at the pool. Everything else the pool's owners sign:

1. A policy at the engine and a rule at the lock for each asset, as [above](#for-the-pools-owner). The policy is filed under the switch's address, because the lock takes the switch for the pool.
2. `hand_over` at the switch, with the lock's address. The status admin now belongs to the switch. The pool keeps its status. The call fails unless the status admin and the lock are the owners' own.
3. `install` at the lock. The pool is closed.

For a pool with three assets, like Fixed v2.1, that makes 8 calls, each with 4 of 7 signatures there. **The way out is one call,** `give_back` at the lock: the status admin belongs to the owners again, and the pool gets the status that they last chose. It asks no price. It also works while Blend refuses to open the pool, which then stays on ice or frozen.

While the lock is in charge:

- `set_status` at the lock is the owners' own stop. 2 and 4 hold through every request, and 0 ends them.
- `set_closed_status` at the switch changes where the closed pool rests. It counts at once. On the code of Precept's pools nothing leads out of status 4. A switch there must rest at 2, and may only take over a pool that was opened before.
- The lock's other admin functions fail, because a status admin can't do these things.

To replace a lock, the way above with `min_collateral` doesn't work here. Call `set_status(4)` at the old lock, then `give_back`. Then `hand_over` to the new lock, `install`, and `set_status(0)` there. No loan gets through in between. The old lock could also give the pool straight to the new one. But the switch then doesn't know whose lock that is, and `set_closed_status` works for nobody until the owners have the pool back. If the pool goes to new owners, they start with `hand_over` as well. The former owners have no say left, whichever way it went.

An app finds the lock like this: the pool's admin is the status admin, whose `get_owner` names the switch, whose `get_admin` names the lock. Check the code of all three. The switch's is sha256 `0ac9700246d7326e366e81c35fe4975716465bff3720c3fedc10160d6c078b51`. Such a pool always says that it is on ice or frozen. Whether the lock lends is in `owners_status` at the switch: 0 means yes, 3 leaves it to Blend's own rule.

### What the switch leaves open

Each of these has a test, in [`limits.rs`](../contracts/firebreak-switch/src/test/limits.rs) or [`owners.rs`](../contracts/firebreak-switch/src/test/owners.rs).

- **Collateral can still leave at a false price,** straight at the pool and through the lock. No status stops that. The lenders can lose everything that person owes by then. The hourly ceiling slows down how that grows and does not limit the sum (test `the_ceiling_limits_debt_by_the_hour_not_in_total`). In our test somebody owes 600 USDC against 1,000 USTRY. At 100 times the true price they take 990 out, and 590 dollars of the debt are lost. On the test network somebody who owed 100 took [75 of 153 XLM](https://stellar.expert/explorer/testnet/tx/22afc3a18155221133a864e61d705b907412e2a27cdd862a523af6aab3554588) straight at the pool and [75 more](https://stellar.expert/explorer/testnet/tx/adc6e9495451fd9c0452a5be289e3393a8677dce6e93d62dcf2b9b4ae55bf7e5) through the lock. 17.55 test dollars of the debt had no cover after the first, 96.83 after the second. The lock alone stops this. The same false price buys no new loan. Without the lock it bought one of 60,000 USDC in the same test.
- **Liquidations stay open,** also at a false price, as with the lock alone. The borrower can answer at any price, though: repay or add collateral and cancel, in one request through the lock. Then the pool only has to find the loan covered at the price it reads. The other side of it: while that price is false and high, a borrower can cancel a liquidation that was right. That is so in every Blend pool, and anybody can start it again.
- **A loan that is repaid in the same request needs a good price, too.** Blend refuses it at both statuses without looking at the rest of the request. The lock alone lets it through at any price. That also stops a liquidator who wants to pay with a flash loan from the same pool.
- **Blend can refuse to open the pool, or to put it on ice,** when many of those who insure it want to leave. If it doesn't open, the lock lends nothing, as Blend would without it. If a pool on ice can't be closed again, no request gets through the lock at all, not even a repayment. Repaying and withdrawing go on straight at the pool. The owners can end that with one call: `set_closed_status(4)`, which Blend always allows.
- **Blend's own page and other apps can't lend from such a pool** until they call the lock. If it is frozen, they can't take deposits either.
- **It excludes the emergency stop.** Both need to own the status admin.
- **The status admin has to serve this pool alone.** The switch takes all of it, so the owners of a second pool behind it could no longer stop that one. A status admin keeps no list of its pools, so its owners have to know this before `hand_over`. At Fixed v2.1 and at BLNT Fixed we found no second pool ([our reading of 28 December](../packages/census/demand/demand-2026-12-28.json), `now.admin`).
- What is said below about the prices, the ceiling, the engine and lost keys holds here, too. One thing doesn't count for the ceiling: debt that somebody takes over from a liquidation or buys from the insurance fund, because neither needs the lock here. No new money leaves the pool that way.

### Costs and checks

One request that deposits, borrows two assets and takes collateral out, like the one [below](#what-it-costs), and a deposit at a price that doesn't pass. The pool rests frozen. Measured on built contract files, not on a network.

| Per transaction | Paid | Refused | Deposit at a bad price | Mainnet allows |
|---|---|---|---|---|
| Instructions | 33.9 million | 15.3 million | 11.9 million | 400 million |
| Memory | 11.3 MB | 7.9 MB | 7.3 MB | 41.9 MB |
| Ledger entries, read and written | 67 | 26 | 27 | 400 |
| Written among them | 16 | 2 | 7 | 200 |

The test is `the_whole_transaction_fits_with_room_to_spare` in [`loans.rs`](../contracts/firebreak-switch/src/test/loans.rs). Its price feeds are light ones of ours. With the real price contracts, on [copies of the two pools](REHEARSAL.md), one loan took up to 26.7 MB of memory and 74.7 million instructions. The heaviest real transaction, with everything else in it, would need 35.5 MB and 122.7 million.

**On the test network** we recorded the whole story on 27 December 2026, on a pool of our own that is built like Fixed v2.1, with 4 of 7 signatures. All prices and coins are test ones. With one false price, February's second loan, 1,000.2 test dollars, was [paid](https://stellar.expert/explorer/testnet/tx/504af984c75031c4c14d72e39d3a8293efce2c29a3cf12e5ea8511d9bf8e768c) before the switch came. After that the pool [refused it](https://stellar.expert/explorer/testnet/tx/1791bd7f0f501c130f033a604614318c6ecae0327e7e8f34f36abd0f292774de), and so [did the lock](https://stellar.expert/explorer/testnet/tx/03cdf0c67a6f34cfdddb93de13750b14bc2ea6565b3112a83545dc2df2017781). The owners went in with [one call](https://stellar.expert/explorer/testnet/tx/e919a35085def9a350f254f6d86717684883be875402e1f0ab37789696f3b055) and [a second](https://stellar.expert/explorer/testnet/tx/7284cfffe0fa51a8e5fa4a44fc1fb7c82792f76b57668ce0c91c0e182b03022b), and out with [one](https://stellar.expert/explorer/testnet/tx/0197421aa4848cb55c69b4d910a3cd8c2820a7522fb02bd61844fcdfbd186290). All 37 steps with their transactions are in [`testnet-switch.json`](../deployments/testnet-switch.json).

**The same on a copy of BLNT Fixed's published code,** set up by us on the test network. It is not that pool. The pool, its price contract, its insurance fund and its status admin run the published code, byte for byte. The tokens, the prices and the owners are ours. That price contract held the first false round back, and five minutes later it let the second one through. Then the pool [paid February's second loan](https://stellar.expert/explorer/testnet/tx/f5747d1d369281f85b053662a0dd5a6ea06d73ba774bf7612903ebbd87b81acc). With the lock in charge the pool [refused it](https://stellar.expert/explorer/testnet/tx/a1c7783763a13c606fffe565f8f7f35e668f3443252ec1944b4ae54918c849fa), and so [did the lock](https://stellar.expert/explorer/testnet/tx/2dfe4b5511a4453bb505f45f45da20ba9cdaa468323a4273d46114f3c74da7b6). Collateral could still leave at the false price, [straight](https://stellar.expert/explorer/testnet/tx/59b8d2f1b01e779654f6a9e225fc2e707b84a2576edc057800ec46ed1ba88ede) and [through the lock](https://stellar.expert/explorer/testnet/tx/7ce1e8f492de361587a2017fb8090ce3fa3e628dc6da2c26698203ee76f4126f). All 40 steps are in [`testnet-switch-blnt.json`](../deployments/testnet-switch-blnt.json).

The same small loan at the first of the two pools, once straight at it before and once through the lock:

| One loan of 10 test dollars | [Plain pool](https://stellar.expert/explorer/testnet/tx/e1e96e059dbfa61c4f52ad76c5732ef8c9aedadb34a46bb8ce637d9d362b129e) | [Lock and switch](https://stellar.expert/explorer/testnet/tx/6f7bdf55269f4b94d6187f103bb4d404c3eb34d1e7df6e3e64900a84087b8cf4) |
|---|---|---|
| Fee paid, in XLM | 0.0112 | 0.0131 |
| Instructions | 4.8 million | 31.2 million |
| Ledger entries, read | 18 | 39 |
| Ledger entries, written | 4 | 7 |

```sh
cargo test -p firebreak-switch
```

We put [39 mistakes into the switch](../scripts/mutants/README.md), one at a time, and a test noticed each one. We chose them ourselves, so this says nothing about mistakes we didn't think of.

## Which opened pool can take what

These are the 15 opened pools we found on Blend and its forks on 27 December 2026. We read the rights of their admins from the function lists of the admin contracts, and we tested the code of the pools on our own copies. We tried nothing on a real pool. No owner of any of them has agreed to the lock or was asked to install it.

| Pools | Pool code | The lock alone | The lock with the switch |
|---|---|---|---|
| **Fixed v2.1, lends today** | Blend v2 | No. Its admin can only set the status | **Yes, for new loans** |
| **BLNT Fixed, lends today** | BLNT V3 | No, for the same reason | **Yes, for new loans** |
| YieldBloxV2, Orbit, Forex, Etherfuse, Spectra PTs | Blend v2 | Yes | Not needed |
| YieldBlent | BLNT V3 | Yes | Not needed |
| Precept deJAAA, USPC, XLM | Precept | No. This code refuses `update_pool` to everybody, and the lock closes a pool with it | Yes, for new loans, if the pool rests on ice (2). But the owners would first have to give up every other right at the pool, for good. We don't recommend that |
| Precept deJAAA (old), earnUSDC, XLM (old) | Precept | No | No. They are at status 4, and [on this code nothing leads out of it](https://github.com/Templar-Protocol/precept/blob/d819beb432d196b09b4410864fba408999cb8ae3/docs/emergency-runbooks/blend/02-blend-pool-admins.md#L77-L82) |
| FixedV2 | Blend v2 | No. Its admin can't change anything any more | No |

"Yes" means that the pool's code and its admin's rights allow it. It says nothing about second price sources, which every asset needs.

What we tested on each of the three codes ([GitHub's run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52195879232)):

| Pool code | Opened pools | Tests of the switch with the lock | One request, straight at the pool | The same through switch and lock |
|---|---|---|---|---|
| Blend v2 | 7 | 60 of 60 | 6.6 million instructions | 33.9 million |
| BLNT V3 | 2 | 59 of 60. One is left out, see below | 13.1 million | 62.4 million |
| Precept | 6 | 10 of the 10 written for this code. The other 60 don't run on it | 7.0 million | 34.3 million |

The request adds collateral, borrows two assets and takes collateral out, on the built contract files. The network allows 400 million instructions. Our price feeds and tokens are stand-ins. Real price contracts take more: on [copies of the two pools that lend](REHEARSAL.md) one loan took up to 74.7 million.

- **The one left out on BLNT V3** is `the_emergency_stop_and_the_door_exclude_each_other`. Our emergency stop accepts one exact build of the status admin. BLNT Fixed has another build, so the stop refuses it before the test gets to its point. The run is green because it leaves this test out by name ([`second-pool.yml`](../.github/workflows/second-pool.yml)).
- **The lock alone on BLNT V3's code** passed all 83 of its tests, both when the pool reads our feed itself and with the price contract of BLNT Fixed in between. For the second, the test clock had to follow that contract, and one answer differs: when the true price comes back after hours of a bad one, loans go on one round (five minutes) later. A test of its own, [`a_price_contract_that_waits_or_lags_opens_nothing`](../contracts/firebreak-door/src/test/prices.rs), checks that nobody gets a loan while that contract has no price, or on an older price that it hands on, unless the second source is just as late. Then a price up to ten minutes old passes, as at every pool with the lock.
- **BLNT Fixed's price contract** gives no price for an asset in the first round after a jump of more than 20% (60% for XLM), with or without the lock. In that round nobody who holds the asset there can borrow. If the next round says the same, the pool takes the price.
- **On the test network** the story of the section above also ran on a copy of the published code of BLNT Fixed, set up by us. All 37 steps came out the same. Three more were needed, because of that price contract: in the first bad round the pool [paid nothing](https://stellar.expert/explorer/testnet/tx/62921eb248261e619a9e038bc16cf5fd0d175ed2653c0d811c3b36c75c17e1d1), in the second it paid February's second loan [without the lock](https://stellar.expert/explorer/testnet/tx/f5747d1d369281f85b053662a0dd5a6ea06d73ba774bf7612903ebbd87b81acc), and with it the lock [refused](https://stellar.expert/explorer/testnet/tx/2dfe4b5511a4453bb505f45f45da20ba9cdaa468323a4273d46114f3c74da7b6). All steps are in [`testnet-switch-blnt.json`](../deployments/testnet-switch-blnt.json).
- **Nothing ran on Precept's code on a network.** We don't recommend the switch to these pools: what their owners would have to give up can't be taken back.

## Limits

- **By itself it needs the full admin role.** We found no large open mainnet pool that could install it that way today. At Fixed v2.1 the admin is a contract that may only set the status. There it takes [the switch](#a-pool-whose-admin-can-only-set-the-status), and stops less.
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

  Only our tools look at them. `new-pool.ts --plan` refuses both, the first unless you add `--accept-short-history`. `pool-test.ts` refuses the second and warns about the first. Whoever calls the contracts without these tools gets no warning. Anybody can read both numbers on the network: `policy` on the engine, and `get_reserve` on the pool.
- **Never set a collateral factor of 100% with the lock.** Then a high enough false price of the pool's own source lets anybody borrow, straight at the pool and through the lock. The second source, the ceiling and [the worst-price rule](WORST-PRICE.md) don't stop it. The more tokens somebody brings, the lower that price can be: with 100,000 of them it was about 17 quintillion dollars each. At 75% and 99% the same prices got nothing. The lock doesn't look at this number, neither at `install` nor at `set_rule`. **So before you install it on a pool that is already open, check the factor of every asset.** The highest we found on mainnet was 95%, on [27 December 2026](../packages/census/snapshots/census-2026-12-27.json). `new-pool.ts` refuses 100%. The test is [`collateral_that_counts_in_full_opens_the_pool`](../contracts/firebreak-door/src/test/attacks.rs).
- **Very large amounts of a token with 18 decimals don't fit.** With more than 170 million such tokens in one position the lock's arithmetic fails, and that person can only repay everything and leave. Stellar's own assets have 7 decimals and don't get there.
- **Anybody can use up the ceiling** and block others for one to two hours, for little more than fees ([above](#using-it-up-on-purpose)).
- **Blend's own page and other apps can't borrow from such a pool** until they call the lock ([what changes in an app](#for-an-app)). It takes 8 added lines in Blend's own web app, with [our library](../packages/adapter/README.md). Blend hasn't reviewed that library, and it doesn't help at the two pools that lend today. A contract that calls it has to read the answer: `Refused` is not an error.
- **A refusal is only recorded if somebody sends the transaction.** A wallet that simulates first sees the refusal and usually won't send it.
- **Loans run one after another.** Each one writes the pool's settings, so other calls to the pool in the same ledger wait their turn.
- **On a network it has only run on testnet,** in our own pools and with prices we made up: [the recorded story](../deployments/testnet-door.json) and the [attack log](ATTACK-LOG.md).
- **Blend's `submit_with_allowance` has no counterpart in the lock.** Straight at the pool it is refused like the others.

## What it costs

One request that deposits, borrows two assets and takes collateral out, in a pool with three assets, each judged on its feed and a second source. Measured on the built contract files with light price feeds of ours, not on a network. We read the limits from mainnet on 27 December 2026. Real price contracts need more: [measured with the switch](#costs-and-checks), one loan took up to 26.7 MB.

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

We also put 61 mistakes into the lock, one at a time, and a test catches each one. Some got past our first tests, so we added tests. [How each was noticed](../scripts/mutants/README.md).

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
