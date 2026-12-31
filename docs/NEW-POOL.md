# Put the lock in front of a Blend pool: one command

**The lock is a contract that you set as the pool's admin. It checks the prices before it passes a borrow request on to the pool. One command puts it in front of a pool that runs Blend's code. The command creates the lock and its policy engine, sets a price rule and an hourly ceiling for each asset in the pool, and makes the lock the pool's admin. After that the pool lends only when two price sources agree, the collateral covers the loan at the worst price of the last 95 minutes, and no more leaves per hour than you allow. It runs on Stellar's test network. With `--dry-run` it prints every call and sends nothing.**

```sh
node scripts/install-lock.ts --pool <pool> --second <price source> --dry-run   # reads the pool, prints the 10 calls, sends nothing
node scripts/install-lock.ts --pool <pool> --second <price source>             # sends them, signed by the pool's admin, about 90 seconds
node scripts/install-lock.ts --pool <pool> --remove                            # takes the lock out again: one call
```

**First the limits.** We have run it only on the test network and on copies of real pools. Nobody outside the project has audited it. No pool uses it, and nobody has asked us for it. We have never sent these calls on the main network, and the command refuses to run on any network but the test network. Don't put other people's money behind it before an audit.

You need Git, Node 22.18 or newer and `npm ci --prefix packages/sdk`. The command signs with the test network keys that our other scripts use, in `~/.config/firebreak/testnet-keys.json`, and only if one of them is the pool's admin. It never prints a key and never writes one.

## What the command does

It reads the pool first. It stops if the pool doesn't run Blend's pool code, if its admin is a contract rather than an account (a lock may already be in place), if the pool is already closed, or if an asset has a collateral factor of 100%. Then it makes these calls. The pool's admin signs all of them and becomes the lock's owner:

| Calls | What |
|---|---|
| 1, 2 | Upload the code of the policy engine and of the lock. Skipped when the network already has it, as the test network does |
| 3, 4 | Create your policy engine and your lock. The command checks that the lock on the network runs the right code, sha256 `3e0ff529…` |
| 5 to 8 | For each asset: the price rule on the engine, the hourly ceiling on the lock |
| 9, 10 | Propose the lock as the pool's new admin, and have the lock accept. From then on Blend refuses every loan that doesn't come through the lock |

Each extra asset adds two calls. No money moves.

**The defaults,** and how to change them:

| | Default | Change it with |
|---|---|---|
| The lock | `deployments/wasm/firebreak_door_worst_price.wasm`, the build with the worst-price rule | `--wasm <file>` for a newer build; step 4 then checks for that file's sha256 |
| The first price | the pool's own price source, which the lock checks | can't be changed: a Blend pool keeps its source |
| The second price | none, you have to name it | `--second <contract>`, a SEP-40 source with a price for each asset. Give it twice for two sources; then one that agrees is enough |
| The rule | within 7.5% of the median of its own last prices, 18 of the 19 earlier prices there, the second price at most 30 minutes old and agreeing (`require_ref` on: in [our ten-user test](TEN-USERS.md#the-four-long-runs) it refused no honest loan while both prices were right) | the numbers are XLM's in [`examples/new-pool.json`](../examples/new-pool.json); for others, `new-pool.ts --plan` takes a whole settings file |
| The ceiling | 5% of what the pool holds of the asset now, in tokens. A pool without deposits gets 0, and nothing can be borrowed until you raise it | `--ceiling XLM=100000`, by symbol or address, in whole tokens. [Which ceiling](#which-ceiling) |

### Our run

On 29 December 2026 we made a fresh test pool on Blend's code with `node scripts/test-pool.ts` ([its record](../deployments/testnet-test-pool.json)). It had XLM and sUSDC, was still in Setup, and its admin was our test key `dao`. Then:

```
$ node scripts/install-lock.ts --pool CCPH47TBIC5K4XB65HZVQMEEKFZOY2P7M3Q2MK2UCF6JDYDY3AQ76BMR --second CBO7ETAVV3QULTRR7UR4JZVK3GNGIQFYIPMWZWYPZCTE34W4FSUXIKYM --ceiling XLM=100000 --ceiling sUSDC=10000 --dry-run
The lock in front of CCPH47TBIC5K4XB65HZVQMEEKFZOY2P7M3Q2MK2UCF6JDYDY3AQ76BMR, on Stellar's test network. Dry run: nothing is sent
The pool:      Blend's own code, Setup. Its admin, GAP7NU2MUMDSP2CNMA2SDN4QUDN47NU4VSWFZLS4XSMKQN3ZONWVXQMP, becomes the owner of the lock
Its price:     CAXHELT4GW4QFJOQLPNV3G4SC25EYMRMH7WHWJSTCHVUMBTWOX2MO2EZ, which the lock judges
Second price:  CBO7ETAVV3QULTRR7UR4JZVK3GNGIQFYIPMWZWYPZCTE34W4FSUXIKYM, at most 30 minutes old
The rule:      a price within 7.5% of its own median and agreed by the second source, 18 of the 19 earlier prices there
The lock:      deployments/wasm/firebreak_door_worst_price.wasm, sha256 3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926. Not audited
XLM            the pool holds 0. Ceiling 100,000 an hour
sUSDC          the pool holds 0. Ceiling 10,000 an hour
[…]
10 calls. Run it again without --dry-run to send them.
```

Without `--dry-run` it sent 8 transactions in 83 seconds, for 0.21 test XLM. The code of both contracts was already on the network, so it skipped calls 1 and 2 ([10 calls in 8 transactions](ADOPT.md#what-it-costs-in-xlm)). The lock [`CBEMVP6Y…`](https://stellar.expert/explorer/testnet/contract/CBEMVP6YX3LK6IXF235ELKVN3LNGXHCC73VXDYU43ZK5IH7ZDI7MP2YQ) was the pool's admin until we [took it out again](#how-to-take-the-lock-out). [The record](../deployments/testnet-install-lock.json).

| Call | Transaction |
|---|---|
| 3. Create the policy engine | [41942378](https://stellar.expert/explorer/testnet/tx/41942378fba34abe09503d917ddceeb46cba431ce4868a27e757393f5b7d14e8) |
| 4. Create the lock | [6714b1f9](https://stellar.expert/explorer/testnet/tx/6714b1f9466647100b0f4309eaaa8d4f695de06f404639210d9f25509dcc6c30) |
| 5. Price rule for XLM | [c990d2ef](https://stellar.expert/explorer/testnet/tx/c990d2efe0deaf3f01a96b5e6d9484fcf923151241d435fd5867790135606242) |
| 6. Ceiling for XLM | [059bb97e](https://stellar.expert/explorer/testnet/tx/059bb97ed42c026556c14c1006fd3bd7d33f09f845fc48cf2a659c4e2e856a88) |
| 7. Price rule for sUSDC | [f84c4ded](https://stellar.expert/explorer/testnet/tx/f84c4ded0dc14ddde1000b411005a2b5e32a7c544b888b7cba33373815c0e960) |
| 8. Ceiling for sUSDC | [7648cd99](https://stellar.expert/explorer/testnet/tx/7648cd99583e3dfdccd522d189f36210c0455ac2e70ca76d75e36dfefff60218) |
| 9. Offer the pool to the lock | [37157dc4](https://stellar.expert/explorer/testnet/tx/37157dc4fba458735070686612f371585fb72333fb5972fd5b1362d7f82173a6) |
| 10. The lock takes it | [23d67c34](https://stellar.expert/explorer/testnet/tx/23d67c3485514dcb670dacdb4d7fd02a6cec446a0799a111e8ce2faf32931386) |

**How long it took,** timed again on a second fresh test pool from this checkout on 29 December 2026: the dry run took 9 seconds, the install 66 seconds and `--remove` 16 seconds. Not counted: `npm ci --prefix packages/sdk`, 38 seconds on our laptop, and making the pool itself.

| | |
|---|---|
| Signers | One account, the pool's admin. On the test network it has one key; on a real pool it should have several |
| Approvals | 8 transactions, each signed by that account and nobody else. 10 on a network that doesn't have the code yet |
| Authority that moves | The pool's admin role moves from the owner to the lock. The owner owns the lock and the engine |
| Fee | 0.21 test XLM for the 8, both times. Uploading both contracts' code costs 96.73 XLM on real mainnet data ([record](../eval/mainnet-dryrun/66250607/results.json) and [eval/lock-costs.json](../eval/lock-costs.json)), and only if nobody has paid it yet |
| Afterwards | Pay for the lock's storage at least every 180 days (anyone can), notice when a price source goes silent, and raise the ceiling as the pool grows |

This run didn't try to borrow. [`new-pool.ts`](#or-open-a-whole-new-pool-with-it) makes the same calls and then tries to borrow at a normal and at a false price.

## What the owner keeps

Whoever is the pool's admin before the install owns the lock after it. Nobody else has a role: we hold no key to the lock, the engine or the pool.

**What the owner's key can do. Each takes one signature, and none waits for a delay:**

- **Take the lock out:** `give_back(to)` on the lock restores the pool's own `min_collateral` and makes `to` the pool's admin. It reads no price, no feed and no engine, and it takes effect at once. After that the pool is a plain Blend pool and lends at any price again.
- **Run the pool as before,** through the lock: `update_pool`, `set_status`, `queue_set_reserve`, `cancel_set_reserve` and `set_emissions_config`. The lock stores a new `min_collateral` separately and applies it only while a loan passes through the lock. Blend's own delays still apply, such as a week for new loan rules once the pool is out of Setup.
- **Change the ceiling:** `set_rule` on the lock, at once.
- **Change the price rule:** `set_policy` and `remove_policy` on the engine, at once. The lock refuses an asset that has no rule.

**So the lock can't protect against the owner's key.** Whoever holds it can take the lock out or loosen its rule in the same minute and then borrow at a false price. Give the role to an account with several signers. If its key is lost, nobody can take the pool back.

**What nobody can do:** change the lock's code or its owner. The lock has no upgrade function and no call that sets a new owner, so a new owner or a new build means a new lock. The lock never moves money on its own. [What it does with the role](DOOR.md#handing-it-the-admin-role).

## How to take the lock out

```sh
node scripts/install-lock.ts --pool <pool> --remove --dry-run   # asks the network whether it would take it, sends nothing
node scripts/install-lock.ts --pool <pool> --remove             # the owner calls give_back
```

The owner signs one call. The owner is the pool's admin again, the pool has its old `min_collateral`, and every app works with it as before. On our pool above it took [one transaction](https://stellar.expert/explorer/testnet/tx/b2fd8cfaf19a83d7ac0e46dd0564ebf1e92e79567899dcd85d8086f96ac18bc6) and 16 seconds. Afterwards the command checked that the admin was `dao` again and that `min_collateral` was back at 500000000000000. It is in [the same record](../deployments/testnet-install-lock.json).

**To swap in a newer lock** without leaving the pool open in between: set up the new lock's rules, set the old lock's `min_collateral` to one below the largest number so nobody can borrow, `give_back` to the new lock, `install` it, then set the real number. [The four steps](DOOR.md#for-the-pools-owner). The command can't do this swap yet: `--wasm` only installs a build in a pool that has no lock.

## Is a better price feed enough for you?

Maybe, so look at that first. A feed that reads three sources and takes the price two of them agree on stops the same false loans when one source is wrong. It keeps working when one source stops. It costs less than the lock, and no app has to change. In our test it refused fewer honest borrowers than the lock, as long as at most one source was bad. Use the feed alone if one of these is true:

- Every app must work with your pool unchanged from the first day.
- Nobody should hold an admin role, not even a contract.
- You are confident that two of your sources are never wrong at the same time. When two were wrong for two hours, our test pool lost $11.46 million with the feed and $1.34 million with the lock.

**Use both if you want the lock's limit.** The cost: while the lock's first source is wrong or silent, the lock refuses honest loans too. If that source stops for good, nobody can borrow until you give the lock another one.

A Blend pool can never change its feed. If one source stops for good, a feed of two sources gives no price from then on. A feed of three keeps working as long as the other two agree. All the numbers are in [the comparison](WHY-NOT-A-FEED.md#with-three-sources). `node scripts/new-pool.ts --with-feed` tries both together, with our test version of such a feed, which nobody has audited. In your own settings file the feed goes into `oracle`, and the source that the lock checks goes into `judged_feed`.

Other people have built two such feeds, both entries in the same event as ours. Their READMEs of 28 December 2026 say that each reads Reflector, RedStone and Chainlink, ignores a price that is far from the others, and answers as long as more than half agree. So one wrong source doesn't stop them. We haven't tested them, and neither team had a part in this page.

## Or open a whole new pool with it

For a pool that doesn't exist yet, `new-pool.ts` opens it on the test network with the lock in place before the first loan. It uses new wallets and none of our keys, and then tries to borrow. For the main network, `--plan` lists all 22 calls needed to open a pool, 15 of them by the owner, and sends nothing. [Try your own settings](TEST-YOUR-POOL.md) on a test copy first.

You need Git and Node 22.18 or newer, no wallet and no money. We ran every command here once from a fresh copy, on a slow laptop on 28 December 2026.

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
npm ci --prefix packages/sdk             # 38 seconds
node scripts/new-pool.ts                 # about 5 minutes. Opens a pool with the lock, then tries loans at a normal price, at a false one, and with every source false
node scripts/new-pool.ts --with-feed     # 4 to 6 minutes. The same with a guarded feed as the pool's own price: our test version, not audited
node scripts/new-pool.ts attack          # 1 to 2 minutes. New wallets try the same pool again
node scripts/new-pool.ts leave           # 4 to 6 minutes. Opens another one, and its owner takes the pool back
node scripts/new-pool.ts --plan          # 4 seconds. Lists your calls for the main network and sends nothing
```

The first four send real transactions on the test network and print a link for each. The money and the prices there are ours; the pool's code is Blend's own.

### What our runs showed

**One run.** `new-pool.ts` makes its own wallets, installs the build with the worst-price rule (sha256 `3e0ff529…`), and stops if the network doesn't have that code. [Our run](https://stellar.expert/explorer/testnet/contract/CCH5UR4GZBSI6UIP6SV22RIKPOEE5DDWU2WPCO66LGUQMGIJPNEMBHLA) on 28 December 2026 ended with these five requests, each with 153 XLM as collateral:

| Price of an XLM | Loan | Straight to the pool | Through the lock |
|---|---|---|---|
| $1.057, the normal one | 10 sUSDC | [Refused](https://stellar.expert/explorer/testnet/tx/1f5886001093f5afbefad7ae995f167eeb93178d1a214875e2918d99a276e271) | [Lent](https://stellar.expert/explorer/testnet/tx/88b26337f98737b16f3a29f5d362111b7c85ff6919b34811ca18e1b7616bf4a1) |
| $106.74 at the pool's own source, a false one | 1,000 sUSDC | [Refused](https://stellar.expert/explorer/testnet/tx/3d9e3d63235146a21f4f1ad2b86e5e58cbd8e789d93135d0c7a523462756402b) | [Refused](https://stellar.expert/explorer/testnet/tx/8348bd459b4512950a6a91008ea0666f7840e3f55d76ca3d38ad7a051d78e257): `Abnormal` |
| $106.74 at all three sources, for one round | 1,000 sUSDC | Not tried | [Refused](https://stellar.expert/explorer/testnet/tx/46e394dadbdf38f02891765e8defa7dae99e8dae87550d10b8d5ac78ee47d6f8): `NotCovered`, error 8 |

If every price source lies, the lock held in our test, with a complete price history, until every price had been false for 95 minutes. It can fail sooner if a price has been missing for a long time, or right after a real, sharp price move. Then only the hourly limit is left. [Both cases side by side](TEST-YOUR-POOL.md).

- What was real: the code of Blend's pool, pool factory and insurance fund ([the same files as on the main network](../vendor/README.md)), and our lock and policy engine.
- What we stood in for: our own copies of that factory and fund, the exchange pool whose shares the fund takes, the money, all three price sources and the prices. The prices are USTRY's from [February's attack](DETAILS.md#the-incident-22-feb-2026-utc).

**With a guarded feed as well.** `--with-feed` gives the new pool a different price source of its own: a feed that reads three sources and gives a price only if two agree. It is [our own test version](../contracts/fixtures/guarded-feed/src/lib.rs). Nobody has audited it, and the script uses it on the test network only. The lock then checks the first source, because the feed keeps no older prices, and compares the pool's price with it. [Our run](https://stellar.expert/explorer/testnet/contract/CAWB6ABOFBV3HVDKG2MSXBMHW7K2HJ4DO7N5AB2H3FWHBVMBIW7IQY2M) of 28 December 2026 took 43 transactions, and one more to take the pool back from the lock, with 153 XLM as collateral each time:

| Price of an XLM at the first source | Loan | Straight to the pool | Through the lock |
|---|---|---|---|
| $1.057, the normal one | 10 sUSDC | [Refused](https://stellar.expert/explorer/testnet/tx/f24285bbd9faf2f19f994679e22453f42b61c1f69a2c1a40acf8556f856613ce) | [Lent](https://stellar.expert/explorer/testnet/tx/6995565f21750ec3c48909fd1f8c7ca601e23f5c1baa680107711855d4324b38) |
| $106.74, a false one | 1,000 sUSDC | [Refused](https://stellar.expert/explorer/testnet/tx/3c5ee54ec50144e897908ab787991d811c8a6e6da5ebf00b59490f20d90b713b) by Blend itself: the feed still says $1.057, so the collateral is worth too little (error 1205) | [Refused](https://stellar.expert/explorer/testnet/tx/60b9e6f108e4078085f341e0c8e1351ae1e74c223ebb4a970f9bf61318e98b3f): `Abnormal` |
| $106.74, and at the two other sources as well, for one round | 1,000 sUSDC | Not tried | [Refused](https://stellar.expert/explorer/testnet/tx/7deac314849c31d54249346fe7d0581059053be96e24581056a75c06882f4dd3): `NotCovered`, error 8 |

While the false price lasts it blocks honest loans too, because the lock checks that one source. [What each of the two adds](WHY-NOT-A-FEED.md).

The script writes the addresses to `deployments/new-pool.json`. It keeps no key, so nobody can control that pool later.

## What to prepare

Copy [`examples/new-pool.json`](../examples/new-pool.json) to `my-pool.json`, edit it, and run `node scripts/new-pool.ts --plan my-pool.json`. It checks the file and lists your calls with every argument. It refuses two settings that the contracts would accept: see [Limits](DOOR.md#limits), "can choose badly". The loan rules in the file are those of Fixed v2.1, in Blend's names and units, and the ceilings are made up. `min_collateral` is $5, written with the 14 decimals of this price source. For a source with other decimals, change it.

1. An owner account with several signers. If its key is lost, nobody can take the pool back.
2. Up to eight assets, and Blend's loan rules for each. Once the pool is open, a change takes a week.
3. Two price sources and an hourly ceiling for each asset, see below.
4. The insurance. Blend opens a pool only when its insurance fund holds enough for it. On 27 December 2026 that took 474 shares, about $3,200. You get them back 17 days after you ask, minus what the pool lost.
5. Someone who bids in liquidations, as every Blend pool needs.

### The 22 calls of a new pool

| Calls | What | Who signs |
|---|---|---|
| 1, 2 | Upload the code of the price check and of the lock | Anyone |
| 3 | Make the pool, on the factory that Fixed v2.1 came from | You |
| 4 to 9 | Add the three assets, two calls for each | You, then anyone |
| 10 to 17 | Create your price check and your lock, and set for each asset when a price is normal, and the ceiling | You |
| 18, 19 | Propose the lock as the pool's admin, and have the lock accept | You |
| 20 to 22 | Pay the insurance and open the pool | Whoever pays, you, then anyone |

Nobody can borrow before call 22, and by then the lock is the pool's admin. Each extra asset adds four calls, three of them yours.

What we found on the main network on 27 December 2026:

- **The insurance is the big cost.** Blend opens a pool when its insurance fund (the backstop) [holds enough for it](https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/pool/status.rs#L129-L148). The 474 shares are of an exchange pool and stood for 353,702 BLND and 640 USDC, together about $3,200 ([balances](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/packages/census/snapshots/census-2026-12-27.md#backstops)). The fund pays when the pool loses money. You get shares back [17 days](https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/backstop/src/constants.rs#L14) after you ask for them. If too few are left, or holders ask for 30% back, anybody can switch off the pool's new loans.
- **Use the factory that Fixed v2.1 came from,** as the example does. Blend's older one, `CDSYOAVX...R23G4QSU`, runs the same code. But its fund takes shares of an exchange pool that [held 11 BLND and 2 cents](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/packages/census/snapshots/census-2026-12-27.md#backstops), and no pool we found there has enough insurance.
- **The three price sources in the example come from different operators:** Reflector's feed of Stellar's own exchange, RedStone and Chainlink. We checked the first two at 13,691 rounds from 10 November to 27 December 2026. The lock's price check would have allowed 13,675 of them, for all three assets ([how](../eval/second-sources/README.md#a-new-pool)). At the other 16, about 80 minutes in all, some of the 18 earlier prices were missing. Chainlink can't help there. It can help at rounds where RedStone has no price, because one second source that agrees is enough. The numbers in the file [come from there too](../eval/second-sources/README.md#the-numbers-we-propose). [What is weak about these sources](../eval/second-sources/README.md#what-is-weak-about-it) is on the same page.
- **Someone has to upload the code of our two contracts, and its storage costs rent.** For the engine that is [about 130 XLM a year ($15)](INSTALL.md#what-it-costs). The lock's file is a quarter smaller. Anyone can pay, and all pools share the code.

## Which price sources

For XLM, USDC and EURC there are sources we have tested. For any other asset you have to find a second source yourself. Without one, the lock can't protect that asset.

- The pool's own price comes from Reflector's feed of Stellar's own exchange. A Blend pool keeps its price source for good.
- The second price comes from RedStone. At 13,675 of 13,691 rounds from 10 November to 27 December 2026 the lock would have allowed all three assets. At the other 16, about 80 minutes, earlier rounds were missing, and the lock lends nothing until 18 of the 19 earlier prices are there. Before that period, RedStone wrote USDC's price too rarely. The limits in the file come from this test, and `node eval/second-sources/recompute.ts` repeats it.
- It is better to add Chainlink as well. If RedStone goes silent, the lock keeps lending. But then one source that agrees is enough, so an attacker can pick the weaker one. The file has both. To use only one, delete the other from its list.

One setting is a real trade-off: `require_ref`. The file has it on for XLM and off for the other two. In [a test with ten simulated users](TEN-USERS.md#the-four-long-runs), we ran it two times for four hours each way:

| `require_ref` | Off | On |
|---|---|---|
| A price passes when | it fits the feed's own past and the second price | the second price agrees |
| Honest loans refused while both prices were right | 454 of 3,394 | 0 of 2,929 |
| Lent while both sources lied, and not covered afterwards | $16,771 | $23,175 |

So with it off, honest borrowers lose more; with it on, lenders lose more when both sources are wrong. With it on, the lock trusts the two sources at once when they agree. With it off, a lie has to last a while before the lock accepts it. Every run also had other false prices, so the dollar figures show a direction, not an exact ratio.

**Know this about the pool's own price before you sign call 3.** It comes from trades on Stellar's exchange, the kind of source that was wrong in February. If somebody pushes it, the lock refuses the loans. A liquidation at that price can still start, because the pool starts liquidations itself, without the lock, and a liquidator who repays the debt at once can fill it.

**And for this feed one USDC is always worth 1,** because the feed prices everything in USDC. If USDC really fell to $0.90, RedStone and Chainlink should show it. The lock would then stop borrowing, and collateral withdrawals, for every borrower who holds or owes USDC in the pool. If one of the two still said 1, that one would be enough and borrowing would go on. Chainlink's USDC price stays valid for 25 hours. The lock would not correct the price either. The pool would still value USDC at 1 and wouldn't liquidate loans that USDC no longer covers. The lenders would take that loss. If that risk is too high for you, give the pool a different price source from the start, for example a guarded feed, and put the lock on top.

[What else is weak about these sources](../eval/second-sources/README.md#what-is-weak-about-it).

## Which ceiling

**To start with: the deposits you expect in an asset × 0.05, in tokens.** The ceilings in our file fit 2 million XLM, 200,000 USDC and 200,000 EURC. If both sources are wrong, you can lose that much in two hours, and the same again in the next two.

In ten days of real requests, 5% would have let 97 of 102 loans pass on the two pools above $100,000. On a pool of $37,577 it would have refused 40 requests, most of them collateral withdrawals. So a small pool needs a higher ceiling, at least the largest loan you want to allow. `node eval/real-loans/recompute.ts` counts this again, also for 2% and 10%.

The ceiling doesn't grow with your pool. Raise it with `set_rule`, which takes effect at once. That also ends a blockade: anybody can [use the ceiling up on purpose](DOOR.md#using-it-up-on-purpose), for almost nothing, and block new loans for one to two hours.

**But a higher ceiling raises what you can lose by the same amount.** In [the same test](TEN-USERS.md#what-went-wrong), honest loans had used up a ceiling of 10,000 sEURC, and the owner raised it to 24,842. Then both sources lied, and an attacker took 12,590. So check both prices yourself before you raise it, and lower it again afterwards.

## What it costs

| | |
|---|---|
| Uploading the code of both contracts, once | 96.73 XLM: lock v3 and the engine, as a dry run asks on real mainnet data, read-only ([record](../eval/mainnet-dryrun/66250607/results.json) and [eval/lock-costs.json](../eval/lock-costs.json)) |
| Storing it, every year | 230 XLM, before the worst-price rule. In [lock v3's bill](../eval/lock-bill.md), with three contracts: 276.2 XLM |
| Your settings, every year | 2.5 XLM |
| The other 20 calls, once | about 1 XLM |
| A borrower, for each loan | 0.0019 XLM more, 0.02 US cents |
| Insurance | about $3,200, see above |

**About 235 XLM ($27) in the first year and 233 in a later one, plus the insurance.** We measured that with the lock before the worst-price rule. The new file is 11% larger, so expect about 11 XLM more a year. The upload already pays for the first 120 days of storage. The yearly figures are what the network actually charges; a dry run quotes 15% more at first. The 96.73 XLM for the upload is such a quoted price. All pools share the code, so only the first pool has to pay for it. From [dry runs](../eval/lock-costs.json) and the test network. [Lock v3's bill](../eval/lock-bill.md), for a pool with three contracts, is about 282 XLM in the first year and 279 XLM in a later one: the figure [ADOPT.md](ADOPT.md#what-it-costs-in-xlm) gives, and an upper bound for a new pool, which needs two. We have no price for an audit.

## What apps must change

**No app can borrow from your pool until it sends its requests through the lock, and that includes Blend's own page.** So ask the apps you rely on first. Deposits and repayments work as before. In a small script the change is two lines and one new answer, `Refused`: the transaction succeeds and nothing is lent. [Blend's web app](../examples/blend-ui/README.md) took 120 added lines in five files. With [our library](../packages/adapter/README.md), which has 201 lines, it takes 8. The library isn't on npm, nobody at Blend asked for it or has reviewed it, and it doesn't help contracts that borrow. We tried false locks against it only in unit tests. [What an app has to get right](DOOR.md#for-an-app). This sends a loan both ways, at a normal and at a false price:

```sh
cd examples && npm ci && node borrow-through-the-door.ts     # about 100 seconds, and 40 more for the install
```

## If you take BLNT's code, or Precept's

Of the 10 pools opened in 2026 that we found, 2 run Blend's own code, 2 BLNT's and 6 Precept's.

- BLNT V3: the whole lock works, and it passed all 83 of its tests on a copy of that code. Our scripts open pools only on Blend's factory, and `install-lock.ts` accepts only Blend's own pool code. So you open the pool their way and install the lock [by hand](DOOR.md#for-the-pools-owner) before the first loan. We haven't tried that from start to end.
- Precept: the whole lock doesn't work, because that code refuses a setting the lock needs. A smaller version could check new loans, but the owners would have to give up every other right for good. We don't recommend it.

[Which pool can take what](SWITCH.md#which-opened-pool-can-take-what).

## Who looks after it

- Your pool: you. Nobody on our side watches it. The lock needs no bot, but borrowing stops when a price source goes silent, and somebody has to notice. Somebody also has to pay for storage at least every 180 days. Anyone can.
- The code: nobody has promised to maintain it. It is open source (MIT). Nobody can change a lock once it is in place, so the only fix for a bug is to install a new lock.
- If we disappear, nothing changes in your pool. We hold no key to it, and you can take the lock out without anyone else.
