# The price door

**A separate, optional product.** It is not part of the emergency stop. The stop never holds back a withdrawal. The door does: in a pool that uses it, people in debt need this contract to withdraw collateral. It has not been audited, and no mainnet pool uses it.

**What it does, in one sentence:** in a pool with the door, nobody can borrow, or withdraw collateral while in debt, unless the prices are checked in the same transaction, and no bot has to run for that check. It does not see liquidations ([limits](#limits)).

Code: [`contracts/firebreak-door`](../contracts/firebreak-door/src/lib.rs). It works on Blend v2's own pool code, unchanged. What we tried against it, and what held: [DOOR-ATTACKS.md](DOOR-ATTACKS.md).

## How it works

Blend has a setting called `min_collateral`: the least collateral that somebody with a debt may have. Blend checks it after a loan, after a withdrawal of collateral, after taking over a debt from an auction and after the end of a liquidation. It skips the check for anybody who ends without debt.

1. The door is the pool's admin. It keeps `min_collateral` at the largest possible number. No collateral is ever worth that much, so Blend refuses every request that would need the check.
2. A borrower calls the door's `submit` or `flash_loan` with the same arguments as Blend's own.
3. The door checks the price of everything the borrower holds as collateral or debt, and of everything the request asks for. If nothing can leave the pool with the request, no price has to pass: deposits, more collateral, repayments, and the end of one's own liquidation.
4. If the prices pass, or none has to, it sets the owner's normal number, passes the request on, and sets the largest number again. All of this is one transaction. If any part fails, all of it is undone.
5. If a price doesn't pass, the number stays where it is. The door still offers the request to the pool, because a request that ends without debt works anyway. If the pool refuses it, the door answers `Refused` with the asset and the reason, and records an event. The transaction itself succeeds, so the record stays on the ledger.

Nobody can slip in between steps 3 and 4. Soroban, Stellar's contract system, refuses any call back into a contract that is still running, and both the pool and the door are. Blend makes its own check before the receiver of a flash loan gets control, so a borrower can't change a price in between either.

| Request | Straight to the pool | Through the door |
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

The borrower signs one call: the door's, with the pool's call and the token transfers inside it. That signature is worth nothing for another amount, another receiver, a second time, or straight at the pool.

## What has to be true of a price

For each asset, in this order:

1. The owner has set a rule and a policy for it. No rule: `NoRule`.
2. The policy engine calls the price normal. This is the same code and the same rule that the emergency stop uses ([SPEC.md](SPEC.md)). A bad price: `Abnormal`. A missing or old price, or too little history: `CannotJudge`. If the engine itself fails: `EngineFailed`.
3. A second, independent source answered in time and agrees. Without one: `NoSecondSource`.
4. The price the pool is about to use is the price that was judged, within a gap that the owner sets. Otherwise: `PoolPriceDiffers`. This matters because a pool can read its price through an adapter that lags one round behind the feed. Then the feed looks normal again while the pool still uses the bad price.

### The patient attacker

The rule compares the newest price with the median (the middle value) of the rounds before it. Somebody who holds a bad price long enough owns the median, and then the history calls the bad price normal. In our test this takes 50 minutes.

So the door does not trust a feed's own history alone. **It requires a second source.** We looked at the other way, searching the stored rounds for a jump. A feed hands out 20 rounds, which is 100 minutes. After that no jump is left in sight, so it only makes the attacker wait longer. A second source has no such limit: the attacker has to hold a false price on two feeds at once.

The engine refuses a second source that is the same contract as the feed. It can't tell whether two contracts read the same thin market. That is for the owner to find out.

An asset can have up to four second sources, and **one that agrees is enough:** the engine takes the one closest to the feed. So another source keeps the door working when one goes silent. It also gives an attacker one more to choose from: two are only as good as the weaker one.

`require_ref` in the policy decides what happens after an attack or after a real jump. If it is on, the door passes as soon as both sources agree. If it is off, the feed's own history has to be normal again too. That takes 50 minutes more, and it also stops honest borrowers after a real jump.

## The ceiling

Somebody may move both sources, or climb slowly enough that no rule notices. For that the door has a limit that looks at no price at all. For each asset the owner sets how many tokens may leave in any 60 minutes, as new debt or as collateral that people withdraw while they stay in debt. A request that ends without debt never counts.

- It counts for the whole pool, so more accounts don't help. It counts each asset apart, so a pool with three assets can lose three limits in an hour.
- It counts the balance of a request. A loan repaid in the same request uses up nothing.
- Collateral that leaves in step with repaid debt uses up nothing (see below).
- A debt taken over from a liquidation and kept counts like a loan. **We found this by attacking our own contract:** at first it didn't count, and with two wrong sources any debt could move onto worthless collateral at once, while the borrower left with the good one. The test `a_debt_taken_over_counts_like_a_loan` runs that attack.
- A liquidator who repays in the same request uses up nothing.
- The count runs per clock hour, and the hour before counts in full. So no 60 minutes see more than the limit, wherever they start. What was used is free again after one to two hours.
- A request above the limit fails with `OverCeiling`. Unlike a refused price, that is not recorded on the ledger.
- A limit of 0 closes an asset to new debt and to everything else that counts.

It is a limit per hour, not "no loss". Over many hours it adds up. It buys time for people.

We also show the loss. On testnet we made both sources lie on purpose. The door then [paid out 61,249.28 sXLM](https://stellar.expert/explorer/testnet/tx/c874f444a6324f07c85da95ad97672d810b9728e1b673fceff9e76738e3f2959) (test tokens, February's third loan divided by 1,000). It [refused the same loan a second time](https://stellar.expert/explorer/testnet/tx/8edb7c90d957927acefa841f20ca98e6ae9ec0f854a4c2bf82e77eab5b5e0b1d), because the ceiling there was 100,000 an hour.

### Paying back in step

Somebody who pays back 30% of a loan may take 30% of the collateral out, at any size, and nothing counts. Taking 40% out counts as 10%. The prices still have to pass.

Why this can't be turned against the pool: say 70% of the debt is still owed. Then the door lets at most 30% of each collateral go uncounted, so at least 70% of each is still there. A position cut to 70% on both sides is covered exactly as well as before, because both sides shrink by the same factor, whatever the prices are. More collateral or less debt than that can only be better, because no price is below zero. So this holds at true prices and at false ones, and the door needs no price for it.

With several debts, the one that shrank least decides. If any debt grew, is new or stayed as it was, all of the collateral taken out counts. Every rounding counts a little too much, never too little. However an exit is split into steps, no more than the exact part is ever free. Tests check this at random positions and random prices, false ones included.

**We changed this after seeing ten days of real loans** (next section). Before, all collateral that people withdrew while they stayed in debt counted.

### What a ceiling costs honest people

We took ten days of real requests on three mainnet pools, 17 to 27 December 2026, and counted them the way the door does: [eval/real-loans](../eval/real-loans/README.md). No price we could judge was wrong when these requests came, so every refusal is a cost to an honest user. The ceiling in this count is 5% of what lenders had in each asset on the first day.

- The door would have refused 45 of 264 requests: 1 on Fixed v2.1, 4 on BLNT Fixed, and 40 on YieldBlent, a pool of $37,577.
- On the two pools above $100,000, 97 of 102 loans pass (95.1%).
- 38 of the 45 were people in debt withdrawing collateral, 19 of them while paying back debt. **Our rule for paying back in step freed none of them.** The 19 came from one account that owed two assets and paid back one, and the debt that shrank least decides.
- A ceiling is a fixed number of tokens, so it ages. One asset had 4 tokens in it on the first day, and 23 withdrawals of it are refused. Raise the ceiling when an asset grows.

Debts taken over from liquidations are not in this count. There were two, both small ([below](#when-a-price-really-crashes)).

### Using it up on purpose

Anybody can borrow up to the ceiling and so block others for one to two hours. **It is cheap, and it takes no money of one's own.** The door counts what left and never what came back, because money that one person pays back must not make room for another who steals.

- A contract can borrow through the door, pay back at the pool and take its collateral out, all in one transaction. Then no interest falls due. In our test it costs one unit of rounding (0.0000001 USDC) and the network's fees.
- For a ceiling of 1,000,000 USDC an hour, at the factors of Fixed v2.1, that takes XLM worth about $1.4 million as collateral, for the length of that transaction. The blocker needn't own it: another pool can lend it for exactly that long (a flash loan). Holding the loan for an hour instead costs about $9, at the 7.84% a year we read there on 27 December 2026 (ledger 66218098).
- To keep it up, the blocker has to come back about once in two clock hours, before anybody else borrows. The block is all they get for it.

Meanwhile deposits, repayments, leaving without debt and leaving in step with repaid debt all work. New loans, and other withdrawals of people in debt, don't. **The way out is the owner's:** `set_rule` with a higher ceiling counts at once. Our test shows the block and the way out.

## When a price really crashes

That is when liquidations matter most, and liquidators don't need the door. In our test USTRY falls 20% in one round, for real and on both sources. A borrower owes 600 USDC against 1,000 USTRY, which is now too little by Blend's rules. A stranger starts the liquidation at the pool. Fifteen minutes later a liquidator takes over 360 USDC of the debt, pays it back in the same request and leaves with 468 USTRY worth $374, straight at the pool, while the door still refuses USTRY's price.

Real liquidators work this way too. In the ten days above, the three pools had 26 such fills ([each with its transaction](../eval/real-loans/liquidations.csv)). In 24 of them the liquidator paid the debt back in the same transaction and owed nothing else in that pool, so the door would not have been asked. The other two, by one account, kept the debt: 266 XLM and 12 USDC at most. With a door they would have needed it, and would have counted like loans.

Who can't act in that moment, if they hold or owe the asset that crashed:

- people in debt who want to borrow more, or to take collateral out without paying everything back
- liquidators who want to keep the debt they take over, or who already have a debt in this pool. When the prices pass again, what they keep is still bound by the ceiling

People whose loan is being liquidated can act. More collateral or a smaller debt ends the liquidation at any price, as at every Blend pool, if the pool then finds the loan covered. That request goes through the door.

For how long depends on the policy. If the second source decides alone (`require_ref` on), until both sources agree, which can be in the same round. If the feed's own history has to be normal as well (off), until the new price has filled half of it: 50 minutes after the first round at that price. A price that keeps moving starts the wait again. If the second source goes silent, it lasts until that one answers or the owner changes the policy.

## Open a pool with the door

One command opens a new Blend pool with the door in charge, on Stellar's test network. Then it tries the door. It makes its own wallets and needs no key of ours. You need Node 22.18 or newer.

```sh
npm ci --prefix packages/sdk
node scripts/new-pool.ts          # 36 transactions, about 4 minutes, 0.9 test XLM in fees
node scripts/new-pool.ts attack   # tries the door of that pool again, with new wallets. About 80 seconds
```

It prints each transaction with its link. [Our run](https://stellar.expert/explorer/testnet/contract/CA2LQZXXW4QL2TH3P4SBLGFTTRI625LYVQEU2QL7N6IIJWADTSXRPVP4) ended with these four requests, each with 153 XLM as collateral:

| Price of an XLM | Loan | Straight to the pool | Through the door |
|---|---|---|---|
| $1.057, the normal one | 10 sUSDC | [Refused](https://stellar.expert/explorer/testnet/tx/9275cfff585c5c1219a9a7ffc8c15f04bb15e3c4e2bce1cf9c9229089cc705cd) | [Lent](https://stellar.expert/explorer/testnet/tx/d3c12ec24666be2fc1007816bafe14040daa566958cb38f5f2bf37009ad81e09) |
| $106.74, a false one | 1,000 sUSDC | [Refused](https://stellar.expert/explorer/testnet/tx/f38efbded6e0167da1ce4deeda4ad1aaa3500652fb9b8e364ed7cc6b89b243fa) | [Refused](https://stellar.expert/explorer/testnet/tx/c02e67320db885ca81df4f7b451ea3ac24398a03df474b5dc86a6ae75c20b571): `Abnormal` |

- **Real:** the code of Blend's pool, pool factory and insurance fund, [the same files as on the main network](../vendor/README.md), and our door and policy engine.
- **Stand-ins:** our own copies of that factory and fund, the exchange pool whose shares the fund takes, the money, both price sources and the prices. Those are USTRY's from [February's attack](DETAILS.md#the-incident-22-feb-2026-utc).

The addresses go to `deployments/new-pool.json`. No key is kept, so nobody can give orders to that pool later.

**For the main network, `--plan` lists the calls** a real owner would make, in order, with who signs each one and every argument. It sends nothing:

```sh
node scripts/new-pool.ts --plan                # examples/new-pool.json, a pool with XLM and USDC
node scripts/new-pool.ts --plan my-pool.json   # your own copy of that file
```

The example has 18 calls: 12 by the owner, one by whoever pays the insurance, and five that anyone may send. Nobody can borrow before the last one, and by then the door is in charge. The test run makes the same calls in the same order, but skips an upload if the network has the code already.

The file holds your accounts, the pool's price source, and for each asset a second price source, an hourly ceiling and Blend's loan rules, in Blend's names and units. We copied the loan rules from Fixed v2.1 and made the ceilings up. [Choose your own](#for-the-pools-owner). `min_collateral` is $5, written with the 14 decimals of this price source. For a source with other decimals, change it.

What we found on the main network on 27 December 2026:

- **The insurance is the big cost.** Blend opens a pool when its insurance fund (the backstop) [holds enough for it](https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/pool/status.rs#L129-L148). That was 474 shares of an exchange pool, which stand for 353,702 BLND and 640 USDC, about $3,200 together ([balances](../packages/census/snapshots/census-2026-12-27.md#backstops)). The fund pays when the pool loses money. You get shares back [17 days](https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/backstop/src/constants.rs#L14) after you ask for them. If too few are left, or 30% are asked back, anybody can stop the pool's loans.
- **Take the factory of Fixed v2.1,** as the example does. Blend's older one, `CDSYOAVX...R23G4QSU`, runs the same code. But its fund takes shares of an exchange pool that [held 11 BLND and 2 cents](../packages/census/snapshots/census-2026-12-27.md#backstops), and no pool we found there has enough insurance.
- **The same operators run both price sources in the example** ([more](../eval/README.md#second-experiment-with-a-reference-price)). One follows trades on Stellar's own exchange, the other follows outside exchanges. A second source from somebody else would be better.
- **The code of our two contracts has to be uploaded, and its storage costs rent.** For the engine that is [about 130 XLM a year ($15)](INSTALL.md#what-it-costs). The door's file is a quarter smaller. Anyone can pay, and all pools share the code.

We have never sent these calls on the main network.

## For the pool's owner

1. Deploy a policy engine whose DAO is the owner (Shadow mode is enough), and set a policy with a second source for every asset in the pool. The engine holds eight per pool.
2. Deploy the door with the owner, the pool and the engine. Call `set_rule(asset, cap, max_gap_bps)` for each asset.
3. Let the pool's admin call `propose_admin` with the door's address, then call `install`. The door takes the role, remembers the number in force and closes. If the role was offered to anybody else, `install` fails and changes nothing.

While it is installed, the owner uses the door for Blend's admin functions: `update_pool`, `set_status`, `queue_set_reserve`, `cancel_set_reserve`, `set_emissions_config`. The number given to `update_pool` is kept apart and only counts while a request passes through, so changing a setting can't open the pool by accident.

**The way out is one call.** `give_back(to)` puts the owner's number back and hands the pool to `to`. It asks no price, no feed and no engine. If `to` signs the same call, the role moves at once. If not, the number is back at once and the role waits until `to` accepts it.

There is no upgrade function. This is how to replace a door without leaving the pool open in between:

1. Set the policies and rules of the new door.
2. On the old door, call `update_pool` with `min_collateral` = 170141183460469231731687303715884105726. That is one below the largest number, and no collateral is worth that much either.
3. Call `give_back` on the old door with the new door's address, then `install` on the new door.
4. On the new door, call `update_pool` with the real number.

From step 2 to step 4 nobody in debt can borrow or withdraw collateral. The pool's status 2 is not enough for this: it stops loans, but not people in debt who withdraw collateral at a wrong price. The test `between_two_doors_the_pool_stays_closed` shows both.

**Choosing the numbers.**

- The two sources may differ by `ref_max_dev_bps`, and the pool's price by `max_gap_bps` more. An attacker can use that room. Keep the sum well below what the pool's own factors leave: with collateral counted at 75% and debt at 90%, a loan is at most 67.5% of the collateral's value.
- The ceiling should be above the largest honest hour and below what the pool can lose. It is a number of tokens, so change it when the pool grows.

## For an app

Blend has a toolkit for apps, [`@blend-capital/blend-sdk`](https://www.npmjs.com/package/@blend-capital/blend-sdk). We tried version 4.0.0. The loan it builds goes through the door as it is. **Two lines change, and there is one new case.**

| | Pool without the door | Pool with the door |
|---|---|---|
| 1. Where the loan goes | `new PoolContractV2(pool)` | `new PoolContractV2(door)` |
| 2. Who reads the answer | `parseResult(r, PoolContractV2.parsers.submit)` | `parseResult(r, readDoor)`, your own function. Blend's parser expects the new position, so it throws on every answer of the door, also when the loan was paid |
| 3. New | The loan is paid, or the call fails | It can also answer `Refused`: nothing was lent, and the user should learn why |

[`examples/borrow-through-the-door.ts`](../examples/borrow-through-the-door.ts) has all three. It sends the same loans to a pool without the door and to one with it, on testnet, with a new wallet and no key of ours. It takes about 90 seconds:

```sh
cd examples && npm ci && node borrow-through-the-door.ts
```

In our run both pools paid 10 sUSDC at the normal price ([without](https://stellar.expert/explorer/testnet/tx/6e135c478aed0051da8f9dfa2f874c09df876f35fea0c050934dea7991bd836f), [with](https://stellar.expert/explorer/testnet/tx/d056b8d5121a9d5787d30168699758189fe421d2c5343c224f214d7ccf055088)). At the false price the pool without the door [paid 1,000 sUSDC](https://stellar.expert/explorer/testnet/tx/121b7c41126c4251a32c4c9e2af86ef5aef378be8d70f198b52f978d6a1065bc), and the door [refused](https://stellar.expert/explorer/testnet/tx/7f70951053234872bee2eff8300a78849ea3a85b9765c399539529148e6dea5e). `flashLoan` changes in the same two lines ([paid](https://stellar.expert/explorer/testnet/tx/94b9cc3cac2ce321b9d82a6279dba248376f02ead2d0d36dfd2ce06bc42cafbe), [refused](https://stellar.expert/explorer/testnet/tx/507c092df32234169f08f5d8bb61fb29c2e4e4c6b684dabeaffc3a0bf994f83f)).

What a real app has to get right:

- **A successful transaction may have lent nothing.** `Refused` succeeds, in the simulation (the trial run before the user signs) and on the ledger. Read the answer both times, because the price can turn bad in between: [here](https://stellar.expert/explorer/testnet/tx/2195434e905fe8d06d6d673bb447e2746f7011593dcf5c4aa3eb85e92ee74457) the simulation said `Done` and the ledger said `Refused`.
- **`prepareTransaction` hides the refusal.** This function of Stellar's own toolkit simulates and drops the answer. Use `simulateTransaction`, read the answer, then `assembleTransaction`.
- **Tell the user the reason.** The example has a sentence for each of the six.
- **The door's own errors get wrong names.** They are numbered 1 to 7, and Blend's `parseError` has other names for these numbers. A loan above the ceiling (2, `OverCeiling`) comes out as `OperationNotSupportedError`. Errors of the pool, from 1200 on, come out right.
- **The new position is not in the answer.** Read it at the pool afterwards, with `pool.loadUser(user)`. To show it before the user signs, take it from the simulation's `stateChanges`, with `Positions.fromLedgerEntryData`.
- **The pool's `min_collateral` is out of reach on purpose.** The owner's own number is `normal()` at the door.

Everything an app reads still comes from the pool. Deposits and repayments may go to either address.

An app can find the door by itself: it is the pool's admin, `pool.metadata.admin` in Blend's toolkit. Any contract can be an admin, though. So check first that its code is the door's, sha256 `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`. GitHub's Windows machine [builds the same bytes](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52166438101) from the source. A Linux build has the same size and another hash.

**Blend's own page would need the same changes.** Going by its code of 10 December 2026, it reads each simulated loan with [the pool's parser](https://github.com/blend-capital/blend-ui/blob/eea41c0cedc734ac23e7746c691b6633d9acd166/src/components/borrow/BorrowAnvil.tsx#L107), and shows every transaction that succeeded [as a success](https://github.com/blend-capital/blend-ui/blob/eea41c0cedc734ac23e7746c691b6633d9acd166/src/contexts/wallet.tsx#L460-L465). We read that code and did not run it.

A test compares the arguments in both contract files, so we notice if they drift apart: [`door-interface.test.ts`](../packages/sdk/test/door-interface.test.ts).

## Limits

- **It needs the full admin role.** We found no large open mainnet pool that could install it today. Fixed v2.1 can't: its admin is a contract that may only set the status.
- **It excludes the emergency stop.** Both need to be the pool's admin.
- **Liquidations at a bad price stay open.** Anybody can start one straight at the pool, and Blend has no setting that stops it. The borrower can end it as at every Blend pool, with more collateral or a smaller debt, but has to send that through the door. It works at any price, if the pool then finds the loan covered. In an earlier version one wrong source was enough to keep them from it, until the liquidation gave their collateral away for nothing. Our test [`a_liquidation_ends_at_any_price_as_without_the_door`](../contracts/firebreak-door/src/test/attacks.rs) has every case, next to the same pool without the door.
- **At a false high price a borrower can end a liquidation that was right,** as at every Blend pool. That price buys no loan, and anybody can start the liquidation again. The test is [`a_false_high_price_ends_a_right_liquidation`](../contracts/firebreak-door/src/test/attacks.rs).
- **The door does not see liquidations.** They run straight at the pool on Blend's own terms: the longer nobody bids, the less the bidder pays, down to nothing after [400 ledgers](https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/auctions/auction.rs#L212-L221), about 33 minutes. So a pool with the door still needs somebody who bids, as every Blend pool does. Debt that is left over goes to the backstop.
- **The pool's insurance fund (the backstop) sells bad debts and interest at the pool's own price, straight at the pool.** A false price can make it sell at a loss. The door doesn't stop that, and Blend has no setting that does.
- **If the door breaks, borrowers must repay in full to leave or to end a liquidation,** until the owner calls `give_back`. When a price source goes silent, that holds for leaving.
- **If the owner's key is lost, nobody can take the pool back.** Use an account with several signers.
- **It is only as good as the two sources.** Two feeds that are wrong together pass. Then only the ceiling is left.
- **Whoever moves only one of the two sources stops loans.** People in debt who touch that asset can't borrow or take collateral out for as long as the two disagree. Deposits, repayments, ending one's own liquidation and leaving without a debt go on.
- **Eight assets at most.** The policy engine holds eight policies per pool, and the door refuses an asset without one. People in debt can't use a ninth asset. If they hold it as collateral, their only way out is to pay everything back.
- **Very large amounts of a token with 18 decimals don't fit.** With more than 170 million such tokens in one position the door's arithmetic fails, and that person can only repay everything and leave. Stellar's own assets have 7 decimals and don't get there.
- **Anybody can use up the ceiling** and block others for one to two hours, for little more than fees ([above](#using-it-up-on-purpose)).
- **Blend's own page and other apps can't borrow from such a pool** until they call the door ([what changes in an app](#for-an-app)). A contract that calls it has to read the answer: `Refused` is not an error.
- **A refusal is only recorded if somebody sends the transaction.** A wallet that simulates first sees the refusal and usually won't send it.
- **Loans run one after another.** Each one writes the pool's settings, so other calls to the pool in the same ledger wait their turn.
- **On a network it has only run on testnet,** in our own pools and with prices we made up: [the recorded story](../deployments/testnet-door.json) and the [attack log](ATTACK-LOG.md).
- **Blend's `submit_with_allowance` has no counterpart in the door.** Straight at the pool it is refused like the others.

## What it costs

One request that deposits, borrows two assets and takes collateral out, in a pool with three assets, each judged on its feed and a second source. Measured on the built contract files, not on a network. We read the limits from mainnet on 27 December 2026.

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

This runs Blend's deployed pool code, our policy engine and the door together. The calls of borrowers and liquidators carry real signatures. One test makes random calls in random order and checks after each that the number reads closed, that nobody in debt borrowed or withdrew collateral at an abnormal price, and that no hour went above the ceiling.

We also put 51 mistakes into the door, one at a time, and a test catches each one. Three of them got past our first tests, so we added tests. [Every mistake](MUTANTS.md#the-price-door).

The same tests on the built contract files:

```sh
stellar contract build --locked --package firebreak-door --out-dir <folder>
cp deployments/wasm/firebreak_policy.wasm deployments/wasm/thin_market_oracle.wasm <folder>
FIREBREAK_WASM_DIR=<absolute folder> cargo test -p firebreak-door
```

On Stellar's test network, with new wallets and without a key of ours:

```sh
bash scripts/try-door.sh           # February's attack in five ways on two equal pools, one with the door. About 75 seconds
node scripts/new-pool.ts           # opens a new pool with the door and tries it. About 4 minutes
node scripts/attack-log.ts count   # recounts the attack log
```
