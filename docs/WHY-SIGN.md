# Why would four owners sign this?

Fixed v2.1 is the largest opened Blend pool we found. Installing Firebreak there takes four of its owners' seven signatures. **None of them has agreed to it.**

**Our own advice for that pool today is Shadow only:** let the rule keep a record, and give it no power. This page says what signing the rest would mean, for that pool or another one.

## What they gain

- **A stop that looks at the price.** Fixed v2.1 can already be stopped without its owners: anyone may call Blend's `update_status`, and that rule stopped new loans there [on 3 and 10 November 2026](../packages/census/demand/demand-2026-12-28.md). But it looks at the pool's insurance fund, not at prices. Firebreak adds the price.
- **Time.** In February all three loans against the bad price at YieldBlox were out [9 minutes](DETAILS.md#the-incident-22-feb-2026-utc) after it appeared. New loans stopped 80 minutes after that price, 71 after the last loan. It took the same account that would have to sign here, listed as the [YieldBlox DAO Security Council](https://stellar.expert/explorer/public/account/GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4). With four signatures it [asked](https://stellar.expert/explorer/public/tx/3612b6b1913c62744e6a3a9bc9fc237e01580f128229a550732de3cd31033453) to take its deposit out of that pool's insurance fund, and Blend's rule then let anyone stop new loans. The vote of that pool's owners took effect after 8 days. In our five testnet runs of 23 December the bot's stop landed 5 seconds after the price.
- **A second line behind the pool's own price check.** That check refuses a bad price once and accepts it when it is repeated. We played that case 20 times on testnet against a prepared attacker. The pool with only the check paid 20 times, the pool with both never. [All races](RACE.md).
- **They keep the last word.** They can overrule a stop or take everything back at any time, with three transactions and no waiting period. [How](INSTALL.md#how-you-get-out).

## What they lose

- **They are no longer the only ones who can stop the pool.** Anyone can, when their rule is met.
- **False stops.** On this pool's prices the rule we chose for XLM had none in the later 303 days. Without a second price to compare with, it had 4. A stop blocks new loans for at least 30 minutes, and some stops wait until the owners act.
- **At level 4, which we suggest, nobody can add collateral during a stop.** A borrower close to liquidation can then only repay. At both levels borrowers can't cancel a liquidation of their own loan until the stop is lifted, even if the price that caused it was wrong.
- **Simplicity.** One more contract sits between them and the pool's status, and it is unaudited.

[The full list](INSTALL.md#what-you-give-up).

## What it costs, and who pays

- **About 184 XLM a year, $21 on 27 December,** nearly all of it for storing the code on the network. That is at today's lowest storage price, which can rise a lot. The computer for the bot comes on top, and we don't know its price. [The bill, line by line](INSTALL.md#what-it-costs).
- **11 transactions to go in, 3 to come out.** With four signatures each that is 44 and 12.
- **The owners pay, or anyone who wants the stop to work.** Storage and stops can be paid by any account, so lenders could do it too. There is no token and no fee to us, and nobody is paid for sending a stop.
- **An audit is not in the bill.** We have no quote for one.

## The best reason not to sign

**Nothing shows that it would have helped them.** We went through 13 months of prices on the feed their pool reads and [found no bad one](../eval/fixed-v2.1-example.md). That feed takes its prices from exchanges, not from one thin market like the feed in February. So they would put new, unaudited code in charge of the status of a pool with $108M in it, against a danger we have not seen there. And without the pool's own check in front, one trigger lost 26 of 40 races against a prepared attacker.

That is why we say Shadow only. The lock for open pools is no race, so that part of the reason is gone. It has no audit either, so our advice stays the same. What would change our advice: an audit, and a long record in Shadow without a false stop.

## What our data changed

Five decisions we reversed because of our own numbers. Dates are in UTC.

| What we thought | What the numbers said | What we do now |
|---|---|---|
| **"Fixed v2.1 can never install Firebreak."** It stood in our README on 22 December ([5426ff8](https://github.com/Dakshhhhh-ops/firebreak/commit/5426ff8)) | We read its admin contract function by function. It can't hand the pool over, but its own owner can change | The guardian can become that owner ([45e345c](https://github.com/Dakshhhhh-ops/firebreak/commit/45e345c), 23 December). We corrected the claim the same evening ([11c0a04](https://github.com/Dakshhhhh-ops/firebreak/commit/11c0a04)) |
| **"The price's own history is enough to judge it."** We fixed the rule that way before the test ([f97b9de](https://github.com/Dakshhhhh-ops/firebreak/commit/f97b9de), 21 December) | On ten later months of YieldBlox's prices it gave 5 false alarms. 4 were XLM, whose price had really moved ([36d956a](https://github.com/Dakshhhhh-ops/firebreak/commit/36d956a)) | For XLM a second price has to disagree too. On the same months all 4 are gone, though we chose this after seeing them ([6623473](https://github.com/Dakshhhhh-ops/firebreak/commit/6623473)) |
| **"Then EURC needs a second price as well."** Our rule for choosing said so, on the first 98 days of Fixed v2.1's prices | On the next 303 days the second price was wrong once, 1.314 instead of 1.178. That would have stopped a healthy pool until its owners acted | EURC is judged without one ([cce1d09](https://github.com/Dakshhhhh-ops/firebreak/commit/cce1d09), 23 December) |
| **"One fast bot with one trigger will do."** | It was never late, but the order inside a ledger is luck. The attacker won 4 of 5 trial races, then 26 of 40 counted ones | The bot sends several triggers ([23a52e9](https://github.com/Dakshhhhh-ops/firebreak/commit/23a52e9), 23 December). With four, the attacker won 3 of 20. And we now say that Firebreak belongs behind a price check, not alone ([6fd7a0f](https://github.com/Dakshhhhh-ops/firebreak/commit/6fd7a0f)) |
| **"Our contract tests are good enough."** | We planted 54 mistakes by hand, and 12 got past the tests | We added the missing tests, and all 54 are caught ([128ca20](https://github.com/Dakshhhhh-ops/firebreak/commit/128ca20), 24 December). [Every mistake](../scripts/mutants/README.md) |
