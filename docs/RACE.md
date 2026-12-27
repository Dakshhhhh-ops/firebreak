# Can the emergency stop beat a prepared attacker?

**Not reliably. The stop alone can't beat a prepared attacker who can take the loan in the first ledger after the bad price. Use it together with a price check inside the pool.**

- **Alone, the stop is a coin toss, and it did worse than that here.** With one trigger against one attack, the attacker won 26 of 40 races.
- **Four triggers from four accounts help, until the attacker does the same.** The attacker won 3 of 20 races against four triggers, and 13 of 20 when it sent four attacks.
- **With the pool's own price check in front, the stop was in time in every round.** The check refused the first bad price. The trigger landed while it still held, 45 to 60 seconds before the pool would have accepted the bad price. The pool with only the check paid out in 20 of 20 rounds, the pool with both in none.

For an owner:

| What you have | What a bad price costs you |
|---|---|
| Only a price check in the pool, like February's | It holds for one round. If the second round is just as wrong, the pool pays. |
| Only Firebreak | A slow attacker is stopped. A prepared one won 26 of 40 one-against-one races here. By chance alone it would be half. |
| Both | The check buys one round of time, and Firebreak uses it to stop borrowing. |
| A price source that refuses the bad price for as long as it lasts | There is no race. That is stronger than an emergency stop, for any price it recognises as wrong. |

If the bad price is small enough to pass the pool's own check, there is no head start, and it is the first case again.

## Results

Testnet, 23 Dec 2026, from 22:26 UTC. One bad price, then attacker and bot race for the next ledger.

| Setup | Triggers | Attacks | Rounds | Attacker won | 95% range | Expected |
|---|---|---|---|---|---|---|
| today: the bot before this work | 1 | 1 | 20 | **10** | 30% to 70% | 50% |
| fast1: the new bot | 1 | 1 | 20 | **16** | 58% to 92% | 50% |
| fast4: the new bot | 4 | 1 | 20 | **3** | 5% to 36% | 12.5% |
| duel4: the new bot | 4 | 4 | 20 | **13** | 43% to 82% | 50% |

- **All 340 attacks and triggers landed in the first ledger after the price.** Nobody was late. Only the order inside that ledger decided.
- **The new bot is not better with one trigger.** Both bots already make the first ledger. What helps is more triggers.
- **16 of 20 is unlucky, and it counts.** If the true chance is 50%, a result this bad comes up about 6 times in 1,000. We checked afterwards for a hidden bias: the same transactions, ordered by 4,000 random set hashes, give the attacker 50%. We did not run it again.
- No round was void.
- **What else was running:** the four race setups and February rounds 1 to 6 ran at the same time, on their own accounts and pools. From February round 7 on, a trial of the full deployment ran on the same testnet and the same machine.

**February's case:**

| Pool | Rounds | Paid out |
|---|---|---|
| Only its own price check | 20 | **20** |
| Price check and Firebreak, one trigger | 20 | **0** |

- The trigger landed one ledger after the first bad round every time, 45 to 60 s before the second. In February the gap was about 300 s.
- The pool with only the check paid in the same ledger as the second bad round or one later. All 346 attempts on the other pool failed.
- This holds for a check that refuses the first bad round, as February's did.

Every round, with all hashes, is in `eval/race.json`. `node scripts/race-report.ts` prints these tables from it and recomputes each winner and its place in the order from Horizon, which keeps them until testnet is reset. With `--february` it also looks up every transaction of February's case.

## Why nobody can be sure to be first

Stellar shuffles the transactions of a ledger on purpose. The sort key is `sha256(signed transaction) XOR sha256(the whole set)`, and nobody knows the set before it is closed.

- **A higher fee doesn't put you in front.** It only helps you get into a full ledger. In 12,129 pairs of conflicting transactions on testnet the higher bid went first in 50.3%, and in 5,838 pairs on mainnet in 51.4%.
- **Sending earlier doesn't help either,** once both are in the same ledger.
- **From the source,** stellar-core 30.0.0, commit `0e49751a`: `src/herder/TxSetFrame.cpp:197-214` (the shuffle, with the comment "This way people can't predict the order") and `:405-430` (how it is used), `src/transactions/TransactionFrame.cpp:143-151` (the hash), `src/util/types.cpp:93-103` (the XOR). Also CAP-63, "Soroban phase application".
- **Checked on real ledgers:** we recomputed the order of 70 testnet ledgers and 40 mainnet ledgers. All 110 match. `node scripts/apply-order.ts testnet <first ledger> <count>` does it again.
- A validator that builds the set could influence the order. An ordinary sender can't.

## What more triggers buy

One account can have one contract transaction per ledger, so N triggers need N accounts. The bot spreads its copies over the possible hashes. With four triggers that gives the attacker 12.5% instead of 20%.

| Triggers | Attacker's chance, 1 attack | Attacker's chance, same number of attacks |
|---|---|---|
| 1 | 50% | 50% |
| 2 | 25% | 50% |
| 4 | 12.5% | 50% |
| 8 | 6.25% | 50% |

- **Cost:** the trigger that froze the pool cost 0.0435 XLM on average, each duplicate 0.0016. Four triggers are about 0.05 XLM per bad price, on testnet.
- **The attacker can copy too.** A refused attack cost 0.003 XLM. Each copy needs its own collateral, but at a bad enough price that is little. The attacker has more to win than a bot has to spend, so this contest is not one to rely on.
- **Not tested: crowding out.** Everything that touches one pool in one ledger shares a limit of 580 million instructions. From the source, an attacker who reserves that much and bids more than the bot could keep the triggers out of the ledger.
- **Nothing here helps if the loan lands in the same ledger as the bad price, or before it.** The bot can only react to a price it has seen.

## What changed in the bot

- It looks every 0.25 s instead of every second and sends in the first ledger that has the price. On average it takes 0.4 s to simulate and 0.5 s until the network has accepted the transaction.
- `FIREBREAK_BOT_SECRET` takes several keys, separated by commas. Each sends its own trigger.
- It bids 1,000,000 stroops (0.1 XLM) at most on testnet. A transaction is valid for 3 ledgers. If none got in, the bot looks at the chain again and decides anew.

The new bot in the races (the sha256 of the binary starts with `18bedf9fa4a8d4ca`) was built just before commit 23a52e9, from the same source, and later commits changed how it handles failures.

## Rules, fixed on 23 Dec 2026, 21:48 UTC

No commit from before the first round proves this time. You have to take our word for it.

**Where:** Stellar testnet, a trial deployment. Real Blend pools, 1/1000 of February's amounts. One bad price (106.74 instead of 1.057) starts four races at once, one per pool.

**The attacker** is a separate process that only reads the chain. It has signed all three loans as one transaction before the price comes, looks about every 0.1 s, and sends on sight. That is the attacker of the first trial, which won 4 of 5. In no setup is it weaker.

**The bot** is a separate process too. Bot and attacker bid the same.

| Setup | Bot | Triggers | Attack transactions | Attacker should win |
|---|---|---|---|---|
| today | the bot before this work (`83f1214bd4f0a45d`) | 1 | 1 | 50% |
| fast1 | the new bot (`18bedf9fa4a8d4ca`) | 1 | 1 | 50% |
| fast4 | the new bot | 4, spread | 1 | 12.5% |
| duel4 | the new bot | 4, spread | 4, spread, each with its own collateral | 50% |

- 20 rounds for each setup. The attacker wins a round if any of its loans is paid out.
- A bot that is late or silent has lost. That is a result, not a failure.
- A round is void only if the attacker or the price publisher could not act, or a program or the network broke down. Void rounds are listed with the reason and replaced.
- Nothing is changed and nothing is run again after the first counted round. Pilot rounds before it are marked and not counted.
- What the pilots changed: the new bot sometimes sent one trigger instead of all of them, which was a bug and is fixed. In February's case the publisher left out XLM, so the adapter gave no price and the attack crashed. Now every asset gets a price in each round, as on the real feed.

**February's case:** two pools behind the real price adapter of the February pool (same code, same 10% limit against the round before). It refuses the first bad round and accepts the second. One pool has only that check, the other also has Firebreak with one trigger. The attacker sends its loan in every ledger from the first bad round on. 20 rounds. Rounds are about 60 s apart here and were about 300 s apart in February.
