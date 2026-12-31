# Installing Firebreak: one page for a pool owner

This page covers the emergency stop. It stops new loans on a Blend pool when a price looks wrong. You set the rule, and the stop doesn't wait for your signatures. This page says what you sign, what you give up, what it costs and how you get out.

**Know this first.** It is not audited. It has run on testnet only. No pool team has agreed to use it. For Fixed v2.1, the example below, we recommend Shadow mode only: it keeps a record and can't touch the pool. [Why would owners sign at all?](#why-would-four-owners-sign-this)

**You can start without signing anything.** [Our bot can watch your pool from outside](handoff/bot.md#watching-a-real-pool-in-shadow-mode) and record what the rule would have done. It needs no contract, no key and no permission.

## What you sign

This is the route for a pool whose admin is a [status-admin contract](handoff/contracts.md#a-pool-whose-admin-is-a-status-admin-contract), as on Fixed v2.1. The links show the hand-over we recorded on testnet on 23 and 24 Dec 2026, using that contract's mainnet code and an account that needs 4 of 7 signatures. All of it is in [the record](../deployments/testnet.json) under `status_admin`. The guardian accepts that exact build of the contract and no other. Other pools need other calls, and [the check page](https://firebreak-stellar.vercel.app/#/check) lists them for each pool.

Each row is one transaction from the owners' account. [Commands](#commands) explains `call`.

| | Command | What it does | On testnet |
|---|---|---|---|
| 1 | `call $ENGINE set_policy --pool $POOL --asset $ASSET --policy-file-path policy.json` | Writes the rule for one asset. It starts in Shadow. **You can stop here** | [2b42cfd4](https://stellar.expert/explorer/testnet/tx/2b42cfd41b27db013cc2c16bd56777167501c03e91ff1d61a6b412a8dc9396ab) |
| 2 | `call $GUARDIAN set_policy_engine --engine "\"$ENGINE\""` | Tells the guardian, the contract that will set the status, whose rule to follow | [861434d9](https://stellar.expert/explorer/testnet/tx/861434d9a3907d364063732dd57a0ee27e2992156a722f0c4d07813ca4f92e94) |
| 3 | `call $GUARDIAN set_status_admin --pool $POOL --status_admin "\"$STATUS_ADMIN\""` | Tells it to set the status through your admin contract | [d4325792](https://stellar.expert/explorer/testnet/tx/d4325792189c113ae497587870a38e649fca4a1861f3368929ebac90d8e756bc) |
| 4 | `call $GUARDIAN set_target --pool $POOL --enabled true` | Lets the rule stop this pool, once the guardian is in charge of it | [fc62844d](https://stellar.expert/explorer/testnet/tx/fc62844d0f50701df5103f268bf31800a026e94055c17bef39c2504fd489fdec) |
| 5 | `call $SPARE transfer_ownership --new_owner $GUARDIAN --live_until_ledger $UNTIL` | Rehearsal with a spare admin contract that runs no pool. Offer it | [e5e0b40a](https://stellar.expert/explorer/testnet/tx/e5e0b40a09c15718dc203db58949b2793248778db08ea690f075bb9de8374762) |
| 6 | `call $GUARDIAN accept_status_admin --status_admin $SPARE` | The guardian takes it. Only a guardian made for your account can | [11f8bd44](https://stellar.expert/explorer/testnet/tx/11f8bd4412dc9179e2e1ea9085a912464303e980f70b076670b570983eb89064) |
| 7 | `call $GUARDIAN return_status_admin --status_admin $SPARE --to $OWNER --live_until_ledger $UNTIL` | The guardian offers it back | [946dc734](https://stellar.expert/explorer/testnet/tx/946dc734dd0dfcdf135fc82a98ebed217c8943419dc14a18e2ea5737c0ef59c2) |
| 8 | `call $SPARE accept_ownership` | You have it again, so the way out works. If not, stop here | [6e147456](https://stellar.expert/explorer/testnet/tx/6e147456d35b77ecf7ecc3b1d6780f1534211203947560ec403b414fb339799e) |
| 9 | `call $STATUS_ADMIN transfer_ownership --new_owner $GUARDIAN --live_until_ledger $UNTIL` | Offers the real admin contract. **A wrong address here can be final** | [ea3e672d](https://stellar.expert/explorer/testnet/tx/ea3e672da4a247708a4fc67c28c46dd6e9d650879d298cca93b107c3107689f3) |
| 10 | `call $GUARDIAN accept_status_admin --status_admin $STATUS_ADMIN` | From now on the guardian sets the status, for you or by your rule | [5eae13c9](https://stellar.expert/explorer/testnet/tx/5eae13c947c8d7a223ba336d7405e4cd1ed88fab0afc0499b859e9a42b2645b6) |
| 11 | `call $ENGINE set_mode --pool $POOL --asset $ASSET --mode 1` | Switches the rule on for this asset | [c9d4b08e](https://stellar.expert/explorer/testnet/tx/c9d4b08e0ee1557548fd3f17298f2f785c0330c40d44db118962346d53f4a937) |

You need rows 1 and 11 once for each asset. **Before rows 2 and 9, check the contracts** as in [step 7 of the hand-over](handoff/contracts.md#hand-over-with-fixed-v21-as-the-example): who they obey, which code they run and how they were created.

## What you give up

- **You are no longer the only one who can stop the pool.** Anyone can stop it when your rule is met. New loans stop. At level 4, new deposits stop too, and borrowers can't add collateral. Withdrawals, repayments and liquidations go on, and borrowers can't cancel a liquidation during a stop.
- **Reopening takes one more step.** While the price still looks wrong, anyone can stop the pool again. To prevent that, you first [shut the rule out](#how-you-get-out).
- **Your own status calls go through the guardian.** Tools that call the admin contract directly have to change.
- **It covers every pool behind that admin contract,** not only this one. The rule can stop only the pools you name in row 4.
- **The guardian obeys one account, permanently.** To change owners, take control back and install a new guardian.
- **You rely on our code.** A bug in the guardian would be a bug in your pool's control.

You don't hand over money, loan rules or the price source. Your admin contract can't touch them, so the guardian can't either.

## What it costs

<!-- bill:start (npm run bill, in packages/census) -->
| What | How often | XLM | What the owners sign | Where the number is from |
| --- | --- | --- | --- | --- |
| Put the code of both contracts on mainnet | once | 60.08 | nothing, anyone can | dry run, 2026-12-27 |
| Create both contracts, and a spare one for the rehearsal | once | 0.0221 | nothing, if they [check how it was done](handoff/contracts.md#planted-storage) | testnet record |
| Rehearse, there and back | once | 0.0089 | 4 transactions, 16 signatures | testnet record |
| Hand over | once | 0.0287 | 5 transactions, 20 signatures | testnet record |
| Write a policy and switch it on | once per asset | 0.0425 | 2 transactions, 8 signatures | testnet record |
| Storage for the code | every year | 182.69 | nothing, anyone can pay | dry run, 2026-12-27 |
| Storage for the settings of one asset | every year | 1.06 | nothing, anyone can pay | dry run, 2026-12-27 |
| A stop (`trigger`) | each time | 0.0429 | nothing, a bot sends it | testnet record, average of 3. In [the races](RACE.md#what-more-triggers-buy): 0.0435 |
| Reopening (`recover`) | each time | 0.0018 | nothing, a bot sends it | testnet record |
| Overruling Firebreak | each time | 0.0076 | 3 transactions, 12 signatures | testnet record |
| Leaving | once | 0.0021 | 3 transactions, 12 signatures | testnet record |
| A computer for the bot | every year | **unknown** | nothing | we have not rented one |

**Total: about 184 XLM a year ($21) for one asset and one stop, plus the computer.** The first year is 183.9 XLM and a later one 183.8: the upload also pays for the first 120 days of storage. The owners sign 11 transactions in the first year, 44 signatures if each needs four. Shadow only needs one of the two contracts and one transaction for each asset: about 130 XLM a year ($15). One XLM was $0.1153 on 2026-12-27.
<!-- bill:end -->

- **These are the amounts the network keeps.** It charges 15% more at first and refunds the difference. Have 70 XLM ready for the uploads. The dry runs are in [eval/install-costs.json](../eval/install-costs.json).
- **Storage can get much more expensive.** Today it costs the network's lowest price. That price holds until mainnet stores more than 2.0 GB of contract data. On 27 Dec it was 1.7 GB. At 3.0 GB, the network's target, it is ten times as high, and it climbs steeply after that. [On 22 Dec testnet quoted us about 3,868 XLM for one upload](handoff/chain-tools.md#facts-to-quote).
- **The code is stored once for everyone who uses it.** A second pool would add only its own settings, about 1 XLM a year.
- **Nobody pays the storage for you yet, and our bot doesn't either.** Storage can be paid at most 180 days ahead, so someone has to pay it twice a year (see [Commands](#commands)). If it runs out, the next call has to pay to restore the code. We expect that to cost about as much as the upload, and we have not tested a stop in that state.
- **The small amounts are from testnet.** Mainnet charges a new entry for its first 120 days up front. In the record, ours paid for 30. From the entries' sizes we expect a stop to cost about 0.16 XLM there, and all the small amounts together to stay below 1 XLM a year. That is an estimate, not a measurement.
- **Time.** On testnet, a script that held all the keys did rows 1 to 11 in 2 min 25 s, and the way out in 15 s. We don't know how long real owners need. For comparison: when Fixed v2.1 was stopped on 3 and 10 Nov 2026, its owners' call with four signatures came [4 h 9 min and 5 h 19 min later](../packages/census/demand/demand-2026-12-28.md). We don't know when they started signing.

## The owner delay of the lock: how long

This page installs the stop. [The lock](ADOPT.md) is a different contract: the pool's admin is set to it, and it checks prices before it passes a request on to the pool. If you install the lock with an owner delay, we recommend **at least 24 hours**. A queued change is public from the moment it is queued. 24 hours is far longer than a watcher or a liquidator needs to react: in our five testnet runs, the stop bot's call landed 5 seconds after the price ([INSTALL.md](#why-would-four-owners-sign-this)). It also leaves time for a freeze to land, and a freeze needs the admin's signers. When Fixed v2.1 was stopped on 3 and 10 Nov 2026, its owners' call with four signatures came 4 h 9 min and 5 h 19 min later ([the data](../packages/census/demand/demand-2026-12-28.md)). This is guidance for the test network. Our own runs used 60 s and 300 s as test values. `install-lock.ts` refuses a real install without `--owner-delay`, so pass `--owner-delay 86400`; `--no-owner-protection-test-only` lets one key own the lock on test pools, with a loud warning. We recommend a multisig as the delay's admin.

## How you get out

You can leave at any time, even while the pool is stopped. There is no waiting period, and you don't need us.

| | Command | What it does | On testnet |
|---|---|---|---|
| 1 | `call $GUARDIAN set_policy_engine` | Shuts the rule out | [86293a90](https://stellar.expert/explorer/testnet/tx/86293a90aa10f327e1578c7153aaa65becfc3e6fbabf0deb4d7ab28f3971ba87) |
| 2 | `call $GUARDIAN return_status_admin --status_admin $STATUS_ADMIN --to $OWNER --live_until_ledger $UNTIL` | The guardian offers the admin contract back | [448d4066](https://stellar.expert/explorer/testnet/tx/448d4066df30bf7fb5344d4ad4b3aec6218e067bbf8702e819e421100a3fb299) |
| 3 | `call $STATUS_ADMIN accept_ownership` | You are in direct control again | [8f52eec4](https://stellar.expert/explorer/testnet/tx/8f52eec4d48ff69156d77cca646f1f7f33e5c93c0b96db19c013d95bded4c4f7) |

If the pool is still stopped after that, run `call $STATUS_ADMIN set_status --pool $POOL --pool_status 0`.

**To overrule one stop and keep Firebreak,** shut the rule out for this pool, set the status, and let the rule back in once the price is normal:

| | Command | On testnet |
|---|---|---|
| 1 | `call $GUARDIAN set_target --pool $POOL --enabled false` | [fe1d4231](https://stellar.expert/explorer/testnet/tx/fe1d4231a6e8de9d5a7c36da2fa36e531e5aad2145c34bb3fd9aa53d5520e8cf) |
| 2 | `call $GUARDIAN set_status --pool $POOL --pool_status 0` | [cbb5512c](https://stellar.expert/explorer/testnet/tx/cbb5512cd50dd123da51086c3117d7267fa538c6064ac7c55ac9e65638a06f37) |
| 3 | `call $GUARDIAN set_target --pool $POOL --enabled true` | [cc40ef01](https://stellar.expert/explorer/testnet/tx/cc40ef01e3baf34e09120b63c4ec23c8f5fa591578507f00c9c03eb7f1593fe2) |

## Commands

For bash and stellar-cli 30.0.1, from the root of this repo.

```sh
export STELLAR_RPC_URL=https://rpc.lightsail.network
export STELLAR_NETWORK_PASSPHRASE="Public Global Stellar Network ; September 2015"
POOL=C... ASSET=C... STATUS_ADMIN=C... OWNER=G...   # the pool, one asset's token, the pool's admin contract, its owner
UNTIL=...                                           # the current ledger + 120960: an offer stays open for about a week
ANYONE=...                                          # any funded key of yours, for the calls that need no owner

# Builds one call and tries it on the network. Nothing is sent. If it would fail, you see the error.
call() { stellar contract invoke --source-account $OWNER --build-only --id "$1" -- "${@:2}" | stellar tx simulate --source-account $OWNER > ready.xdr; }

# Each signer adds a signature to the file, on their own machine. --sign-with-ledger works too. Then anyone sends it.
stellar tx sign --sign-with-key <signer 1> < ready.xdr > signed1.xdr
stellar tx sign --sign-with-key <signer 2> < signed1.xdr > signed2.xdr
stellar tx send < signed4.xdr                       # send it before you build the next one
```

**Create the contracts.** The owners sign these three as well, or someone else creates them and the owners check afterwards [how it was done](handoff/contracts.md#planted-storage).

```sh
stellar contract upload --source-account $ANYONE --wasm deployments/wasm/firebreak_guardian.wasm
stellar contract upload --source-account $ANYONE --wasm deployments/wasm/firebreak_policy.wasm

# Builds the transaction, and prints the address that the contract will have.
create() { stellar contract deploy --build-only --source-account $OWNER --salt $1 --wasm "${@:2}" | stellar tx simulate --source-account $OWNER > ready.xdr; stellar contract id wasm --source-account $OWNER --salt $1; }
create 01 deployments/wasm/firebreak_guardian.wasm -- --dao $OWNER                       # GUARDIAN
create 02 deployments/wasm/firebreak_policy.wasm -- --dao $OWNER --guardian $GUARDIAN    # ENGINE
create 03 vendor/pool-status-admin/pool_status_admin.wasm -- --owner $OWNER              # SPARE
```

**The rule.** The check page offers a policy file for each pool. Save the `policy` part of one asset as `policy.json`.

**Before row 11** this must answer `true`: `stellar contract invoke --source-account $ANYONE --send=no --id $GUARDIAN -- is_ready --pool $POOL --engine $ENGINE`.

**Pay the storage** at least every 180 days. These four commands cover the code and the two contracts. Seven small entries with your settings are left, and we have no tool for those yet.

```sh
for x in "--id $GUARDIAN" "--id $ENGINE" "--wasm deployments/wasm/firebreak_guardian.wasm" "--wasm deployments/wasm/firebreak_policy.wasm"; do
  stellar contract extend --source-account $ANYONE --ledgers-to-extend 3110399 $x
done
```

**Send the stop.** [Our bot](handoff/bot.md#how-run-behaves) sends it with its own key, which holds a few XLM and is never one of yours. [Several triggers do better than one](RACE.md#what-more-triggers-buy). **Today the bot signs for testnet only,** so it has to be changed before it can run on mainnet. Anyone can send the stop by hand on either network. If the price is normal, the contract refuses:

```sh
stellar contract invoke --source-account $ANYONE --id $ENGINE -- trigger --pool $POOL --asset $ASSET
```

## Why would four owners sign this?

Fixed v2.1 is the largest opened Blend pool we found. Installing Firebreak there takes four of its owners' seven signatures. **None of them has agreed to it.**

**Our own advice for that pool today is Shadow mode only:** let the rule keep a record, and give it no power. This section says what signing the rest would mean, for that pool or another.

### What they gain

- **A stop that looks at the price.** Fixed v2.1 can already be stopped without its owners. Anyone may call Blend's `update_status`, and that rule stopped new loans there [on 3 and 10 November 2026](../packages/census/demand/demand-2026-12-28.md). But that rule looks at the pool's insurance fund, not at prices. Firebreak adds the price.
- **Time.** In February, all three loans against the bad price at YieldBlox were out [9 minutes](DETAILS.md#the-incident-22-feb-2026-utc) after the price appeared. New loans stopped 80 minutes after that price, 71 after the last loan. The stop came from the same account that would have to sign here, listed as the [YieldBlox DAO Security Council](https://stellar.expert/explorer/public/account/GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4). With four signatures it [asked](https://stellar.expert/explorer/public/tx/3612b6b1913c62744e6a3a9bc9fc237e01580f128229a550732de3cd31033453) to withdraw its deposit from that pool's insurance fund, and Blend's rule then let anyone stop new loans. The vote of that pool's owners took effect after 8 days. In our five testnet runs of 23 December, the bot's stop landed 5 seconds after the price.
- **A second line of defence behind the pool's own price check.** That check refuses a bad price once and accepts it when it repeats. We ran that case 20 times on testnet against a prepared attacker. The pool with only the check paid out 20 times, and the pool with both never did. [All races](RACE.md).
- **They keep the last word.** They can overrule a stop or take everything back at any time, with three transactions and no waiting period. [How](#how-you-get-out).

### What they lose

- **They are no longer the only ones who can stop the pool.** Anyone can stop it when their rule is met.
- **False stops.** On this pool's prices, the rule we chose for XLM had none in the later 303 days. Without a second price to compare with, it had 4. A stop blocks new loans for at least 30 minutes, and some stops last until the owners act.
- **At level 4, which we suggest, nobody can add collateral during a stop.** A borrower close to liquidation can then only repay. At both levels, borrowers can't cancel a liquidation of their own loan until the stop is lifted, even if the price that caused it was wrong.
- **Simplicity.** One more contract sits between them and the pool's status, and it is unaudited.

[The full list](#what-you-give-up).

### What it costs, and who pays

- **About 184 XLM a year, $21 on 27 December,** nearly all of it for storing the code on the network. That is at today's lowest storage price, which can rise a lot. The computer for the bot costs extra, and we don't know how much. [The bill, line by line](#what-it-costs).
- **11 transactions to go in, 3 to come out.** With four signatures each, that is 44 and 12 signatures.
- **The owners pay, or anyone who wants the stop to work.** Any account can pay for storage and stops, so lenders could pay too. There is no token and no fee to us, and nobody is paid for sending a stop.
- **An audit is not in the bill.** We have no quote for one.

### The best reason not to sign

**Nothing shows that it would have helped them.** We went through 13 months of prices on the feed their pool reads and [found no bad one](../eval/fixed-v2.1-example.md). That feed takes its prices from exchanges, not from one thin market like the feed in February. So the owners would put new, unaudited code in charge of the status of a pool holding $108M, against a danger we have not seen there. And without the pool's own check in front, one trigger lost 26 of 40 races against a prepared attacker.

That is why we say Shadow mode only. The lock for open pools doesn't depend on winning a race, so that part of the reason no longer applies. But the lock has no audit either, so our advice stays the same. Two things would change it: an audit, and a long record in Shadow mode without a false stop.

### What our data changed

These are five decisions we reversed because of our own numbers. Dates are in UTC.

| What we thought | What the numbers said | What we do now |
|---|---|---|
| **"Fixed v2.1 can never install Firebreak."** It stood in our README on 22 December ([5426ff8](https://github.com/Dakshhhhh-ops/firebreak/commit/5426ff8)) | We read its admin contract function by function. It can't hand the pool over, but its own owner can change | The guardian can become that owner ([45e345c](https://github.com/Dakshhhhh-ops/firebreak/commit/45e345c), 23 December). We corrected the claim the same evening ([11c0a04](https://github.com/Dakshhhhh-ops/firebreak/commit/11c0a04)) |
| **"The price's own history is enough to judge it."** We fixed the rule that way before the test ([f97b9de](https://github.com/Dakshhhhh-ops/firebreak/commit/f97b9de), 21 December) | On ten later months of YieldBlox's prices it gave 5 false alarms. 4 were XLM, whose price had really moved ([36d956a](https://github.com/Dakshhhhh-ops/firebreak/commit/36d956a)) | For XLM a second price has to disagree too. On the same months all 4 are gone, though we chose this after seeing them ([6623473](https://github.com/Dakshhhhh-ops/firebreak/commit/6623473)) |
| **"Then EURC needs a second price as well."** Our rule for choosing said so, on the first 98 days of Fixed v2.1's prices | On the next 303 days the second price was wrong once, 1.314 instead of 1.178. That would have stopped a healthy pool until its owners acted | EURC is judged without one ([cce1d09](https://github.com/Dakshhhhh-ops/firebreak/commit/cce1d09), 23 December) |
| **"One fast bot with one trigger will do."** | It was never late, but the order inside a ledger is luck. The attacker won 4 of 5 trial races, then 26 of 40 counted ones | The bot sends several triggers ([23a52e9](https://github.com/Dakshhhhh-ops/firebreak/commit/23a52e9), 23 December). With four, the attacker won 3 of 20. And we now say that Firebreak belongs behind a price check, not alone ([6fd7a0f](https://github.com/Dakshhhhh-ops/firebreak/commit/6fd7a0f)) |
| **"Our contract tests are good enough."** | We planted 54 mistakes by hand in the emergency stop's contract, and 12 got past the tests | We added the missing tests, and all 54 are caught ([128ca20](https://github.com/Dakshhhhh-ops/firebreak/commit/128ca20), 24 December). [Every mistake](../scripts/mutants/README.md) |
