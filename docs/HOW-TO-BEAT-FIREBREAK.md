# How to beat Firebreak

These are the ways we know to get a loan past Firebreak, or to turn it against the pool it protects. Each one links to a run or a test that shows it. What we know but haven't shown is in the last list. Do you know another one? [Tell us](https://github.com/Dakshhhhh-ops/firebreak/issues/2).

Firebreak has two parts. The [lock](DOOR.md) checks the prices inside each loan. The emergency stop is for pools that are already open. The next two tables are about the lock, the rest about the stop.

Two words first. A **false price** is far from what the thing is worth. The **stop** is the call that makes a pool refuse new loans. Anyone can send it, and the contract accepts it only if the price breaks the rule its owners chose.

## Get past the lock

| How | What happened | See it |
|---|---|---|
| **Make every price source false, and keep it so** | In our test, with a complete price history, the lock with [the worst-price rule](WORST-PRICE.md) paid after 95 minutes, up to its limit per hour. It can pay sooner when a price has been missing for long, at a feed without a past, or right after a real, hard price move | [The loan](https://stellar.expert/explorer/testnet/tx/434620f3166db46c70635432839d88005c714161e9f06f06ff9c461a9dff55d3), when the lock wanted at least 9 earlier prices. Today it wants 18 |
| **Find a lock without that rule, and make both of its price sources false** | It paid $9,857 against collateral worth $162 at once. Its limit per hour then refused the next loan. Our long attack log runs on such a lock | [The run, step by step](PROOF.md#the-lock) |
| **Raise both sources slowly,** in steps that are just small enough | In our test they climbed by 78% in eight hours. With a limit of 100 USDC an hour the pool lent 495 USDC, without one 1,197 | [Test](../contracts/firebreak-door/src/test/ceiling.rs) `a_slow_climb_that_fools_both_sources_meets_the_ceiling` |
| **Raise the feed and one second source together, by 10% a round.** That is the most Reflector allows since 22 December 2026, by its public code. We don't know if that limit is on at every feed | With the code of the real price contracts, the lock paid too much from the fourth round on, after 20 minutes, up to its limit per hour. Two hours later it paid the same again. When only the feed climbed, it refused all 69 rounds | [The tests](../eval/second-sources/README.md#a-feed-that-climbs-and-two-that-climb-together) |
| **Find a pool whose second source only repeats the first** | The lock can't tell. Another contract that hands out the same prices counts as a second source | [The tests](DOOR-ATTACKS.md), under "Wrong prices" |
| **Stay inside the tolerance** | In our settings the two sources may be 6.9% apart, and the pool's own price 1% more. A price that is wrong by less passes, and the loan is a bit too large | [The tests](DOOR-ATTACKS.md), under "Wrong prices" |

## Turn the lock against the pool

| How | What happened | See it |
|---|---|---|
| **Use up its limit per hour** | Nobody else can borrow for one to two hours. It costs little more than fees. The owner can end it with a higher limit | [Test](../contracts/firebreak-door/src/test/ceiling.rs) `a_blocker_pays_almost_nothing_and_the_owner_can_end_it`, [what it costs](DOOR.md#using-it-up-on-purpose) |
| **Silence the second price source** | The lock refuses every new loan. People in debt have to repay in full to get their collateral back, until the source answers or the owner acts | [Test](../contracts/firebreak-door/src/test/prices.rs) `without_a_second_source_nothing_passes` |
| **End a liquidation that is right, while the pool's price is false and high** | The lock lets the borrower do that, as every Blend pool does. The false price buys no loan, and anybody can start the liquidation again | [Test](../contracts/firebreak-door/src/test/attacks.rs) `a_false_high_price_ends_a_right_liquidation`, [more](DOOR.md#limits) |
| **Be in debt already, at a pool where the lock works through the pool's status** | A status stops loans, but not everything else that people in debt can do at a false price. The lenders can lose what people already owe, also what the lock lent them before at good prices, but nothing on top of it. The hourly ceiling limits how fast that debt grows, not how much it becomes | [Test](../contracts/firebreak-switch/src/test/limits.rs) `collateral_still_leaves_at_a_false_price`, `the_ceiling_limits_debt_by_the_hour_not_in_total` |

## Get the loan before the stop

| How | What happened | See it |
|---|---|---|
| **Sign the loans in advance and send them the moment the price appears** | With one attack against one stop, the attacker won 26 of 40 races | [A loan that won](https://stellar.expert/explorer/testnet/tx/704d0a15ff4814727a5e9984f9a7cce5f548a99084b3dfd908a5d68da9a248bd), [one against our newer bot](https://stellar.expert/explorer/testnet/tx/ffefe97be52843d5dde8a504f0a82b4ffc89985ae23369b2269b9956c4308d60), [every round](RACE.md#results) |
| **Send as many attacks as there are stops** | Four against four: the attacker won 13 of 20. One attack against four stops: 3 of 20 | [Four against four](https://stellar.expert/explorer/testnet/tx/439236aeef8a2be865c63f4b5ac9865758b478be59c33cbe58e331298d9b3721), [one against four](https://stellar.expert/explorer/testnet/tx/c46264b8a938d5e3696ca59f3cc091f3080b704bbb04a228acb8bb4154e37af7) |
| **Come when nobody is watching** | Firebreak never acts by itself. In our replay of February, a stop 545 seconds after the first false price blocks nothing | [Move the slider](https://firebreak-stellar.vercel.app/#/replay), [the numbers behind it](../eval/README.md#replay-of-22-feb-2026) |
| **Raise the price slowly** | To double in 24 hours: noticed in time in 2 of 237 runs. By a quarter in 4 hours: 4 of 240 | [Test](https://github.com/Dakshhhhh-ops/firebreak/blob/63b9130/contracts/firebreak-core/src/test.rs#L280), [all attack shapes](../eval/README.md#generated-attacks) |
| **Raise it in steps that are just small enough** | To double by 7% every 55 minutes: noticed in time in 49 of 240 runs | [All attack shapes](../eval/README.md#generated-attacks) |
| **Let the price feed fall silent, then jump** | After 100 minutes without a price: noticed in time in 0 of 240 runs | [Test](https://github.com/Dakshhhhh-ops/firebreak/blob/63b9130/contracts/firebreak-core/src/test.rs#L116), [all attack shapes](../eval/README.md#generated-attacks) |
| **Stay under the limit** | A price up to 7.5% off counts as normal. At 6.9% the stop was refused, and the loan after it was paid | [The refused stop](https://stellar.expert/explorer/testnet/tx/e6210f26516b3d718e1b0d193800a0cdb178180fa6d0879a472d36b4a126f5bb), [the loan](https://stellar.expert/explorer/testnet/tx/83a35761d592275960bffc8c1bcec40440257e427f9119b98ce255a734f7ae07), [test](https://github.com/Dakshhhhh-ops/firebreak/blob/63b9130/contracts/firebreak-core/src/test.rs#L88) |
| **Keep the false price up until it looks normal,** if nobody has sent the stop by then | The rule compares the newest price with the middle one of the prices before it. Once more than half of those are false, so is the middle | [Test](https://github.com/Dakshhhhh-ops/firebreak/blob/63b9130/contracts/firebreak-core/src/test.rs#L280) |
| **Silence the second price,** where the owners require one | Without a fresh second price the contract can't judge, so it refuses the stop at any price | [Test](https://github.com/Dakshhhhh-ops/firebreak/blob/63b9130/contracts/firebreak-policy/src/test.rs#L1363) |

## Take money out during a freeze

A freeze stops new loans. It does not stop withdrawals.

| How | What happened | See it |
|---|---|---|
| **Have a loan already, and take good collateral out** while the false price makes the rest look like enough | In our tests somebody who still owes money takes collateral out of a frozen pool, at both levels of freeze | [Test, milder level](https://github.com/Dakshhhhh-ops/firebreak/blob/63b9130/contracts/firebreak-guardian/src/test.rs#L91), [test, stricter level](https://github.com/Dakshhhhh-ops/firebreak/blob/63b9130/contracts/firebreak-guardian/src/test.rs#L110) |

## Turn the stop against the pool

| How | What happened | See it |
|---|---|---|
| **Set off a false alarm.** Where few people trade, one small trade can do it | February's trade cost 5.35 USDC. On ten months of real prices for YieldBlox's six assets our rule would have stopped loans by mistake 5 times, once for 27 hours | [The trade](https://stellar.expert/explorer/public/tx/60fe039e96e88402d175c8de68e80651874ab125880dd384a1636914ba95bef1), [every stop](../eval/README.md#holdout) |
| **Let the price jump and come back.** The middle price follows late, so the true price looks false for a while | On 22 December 2026 the feed had USDGLO, a dollar token, at 1.22 for a moment. Our rule would have stopped loans in 14 rounds, in 6 of them after the price was back at 1.00 | [The count, on real prices](../eval/real-loans/README.md) |
| **Send the stop late on purpose,** where the owners use one second price. Then only they can reopen the pool | Such a moment existed in 1,417 of 2,873 made-up attacks | [The count](../eval/README.md#the-cost-of-one-reference-some-freezes-wait-for-the-dao), [test](https://github.com/Dakshhhhh-ops/firebreak/blob/63b9130/contracts/firebreak-policy/src/test.rs#L1335) |
| **Push the price down by 7%, wait, and let go,** where there is no second price | The true price then looks false, and only the owners can reopen the pool | [Test](https://github.com/Dakshhhhh-ops/firebreak/blob/63b9130/contracts/firebreak-policy/src/test.rs#L1566) |
| **Publish one false price in every sixth round** | The pool stays frozen, because it needs 6 normal prices in a row | [Test](https://github.com/Dakshhhhh-ops/firebreak/blob/63b9130/contracts/firebreak-policy/src/test.rs#L328) |
| **Keep one of the second prices false** | The pool stays frozen for as long as that lasts, even if the others agree with the feed | [Test](https://github.com/Dakshhhhh-ops/firebreak/blob/63b9130/contracts/firebreak-policy/src/test.rs#L1609) |
| **Lift the stop at the milder level.** Blend's own rule can lift status 2 when most of those who insure the pool queue to leave, and somebody with enough money can bring that about | It works once for each false price, and a loan taken in that gap is gone. The next stop holds | [Test](https://github.com/Dakshhhhh-ops/firebreak/blob/63b9130/contracts/firebreak-policy/src/test.rs#L662), [test](https://github.com/Dakshhhhh-ops/firebreak/blob/63b9130/contracts/firebreak-guardian/src/test.rs#L454) |
| **Keep them in that queue** | Blend then refuses to reopen the pool | [Test](https://github.com/Dakshhhhh-ops/firebreak/blob/63b9130/contracts/firebreak-policy/src/test.rs#L702) |

## Fool the owners before they sign

| How | What happened | See it |
|---|---|---|
| **Offer them a contract whose code can be swapped later** | Our contract accepts it, because its code looks right on that day | [Test](https://github.com/Dakshhhhh-ops/firebreak/blob/63b9130/contracts/firebreak-guardian/src/test.rs#L905), [what to check before signing](handoff/contracts.md#borrowed-code) |

## Known, but without a run or a test here

- **A loan in the same ledger as the false price, or before it.** A stop can only answer a price that is already there. [More](RACE.md#what-more-triggers-buy).
- **Crowding the stop out.** Everything that touches one pool in one ledger shares a limit. Somebody who reserves all of it and bids more could keep the stop out. That is from the network's source. [We haven't tried it](RACE.md#what-more-triggers-buy).
- **Liquidations at a false price.** Neither the stop nor the lock prevents them. That is from [Blend's source](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/pool.rs).
- **A change to the price feed.** The people who run it can replace its contract. Firebreak trusts what it reports. [More](../SECURITY.md#remaining-limits).
- **A contract that ran other code before ours.** It can hold hidden settings. We did this twice in a review, and that test isn't in the repository. [What to check](handoff/contracts.md#planted-storage).
- **A wrong address in the hand-over.** It can be final. [The steps](handoff/contracts.md#hand-over-with-fixed-v21-as-the-example) say when to check it again.

## What held

**Against the lock.** February's three loans on the test network, through the lock and straight at the pool. Also a loan after every price in the feed had become false, because the second source disagreed ([the run](PROOF.md#the-lock)). A program tries again about every five minutes, in [the attack log](ATTACK-LOG.md). Of [the other things we tried](DOOR-ATTACKS.md), seven worked against earlier versions of our contracts and are fixed, four at the lock and three at [the switch](DOOR-ATTACKS.md#the-switch), the contract for pools whose admin can only set the status. A debt taken over from a liquidation didn't count against the limit per hour. `install` accepted a role that had been offered to the wrong address. Our own steps for changing locks let collateral out at a wrong price. And one wrong price source could keep a borrower from ending a liquidation, until their collateral was gone for nothing ([test](../contracts/firebreak-door/src/test/attacks.rs) `one_wrong_source_keeps_nobody_from_ending_a_liquidation`). At the switch, the lock paid a loan at a false price after Blend's own rule had lifted the ice. A former owner could still choose between the two closed statuses. And the hand-over at a switch that somebody else commands took the status admin.

**Against the stop.** With the pool's own price check in front, the check refused the false price once, the stop landed in that time, and the pool gave no loan in 20 of 20 rounds. This needs a jump that is big enough for the check to refuse. [February's case](RACE.md#results).
