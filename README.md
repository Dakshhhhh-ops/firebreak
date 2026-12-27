# Firebreak for Blend pools: an oracle brake

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit), December 2026. Judges: [JUDGE.md](JUDGE.md) is a three-minute tour.

**What broke.** On 22 Feb 2026 one bad price let an attacker borrow about $10.87M from YieldBlox, a pool on the Stellar lending protocol Blend. It took three loans in 217 seconds. New borrowing [stopped](https://stellar.expert/explorer/public/tx/e351d036a15a91b5de3d5d2f8717a82adfffe171ce147398c1d44a56ee3e4a88) 71 minutes after the last one.

**What this does.** A pool's owners decide in advance what counts as a bad price. When one appears on-chain, anyone can stop new borrowing, and the contract checks the price itself. People can still withdraw and repay.

**It works together with the pool's own price check.** That check refuses a big jump for one price round, about 5 minutes on the real feed, then accepts the same price if it is repeated. Firebreak stops borrowing in between. We played that case 20 times on testnet: **the pool with only the check paid the attacker 20 times, the pool with both gave no new loan.** If nothing refuses the first bad price, it is a race, and a prepared attacker won 26 of 40. [All counts](#against-a-prepared-attacker).

**Which real pool could use it.** Fixed v2.1. Of the opened Blend pools we found, it is the largest and the only one with borrowing on: $94.17M supplied and $12.50M borrowed on 23 Dec 2026. Most of that is one position: a single account holds 99.7% of the XLM and owes 99.6% of the USDC debt. Four of its owners' seven signatures could install Firebreak. They have not agreed.

**Try it.** [Attack a test pool, then stop it](https://firebreak-stellar.vercel.app/#/live). One button, no wallet, about a minute.

**Check it.** [Recheck 13 of our claims](https://firebreak-stellar.vercel.app/#/proof) in your own browser, or open the transactions below. [Check any Blend pool](https://firebreak-stellar.vercel.app/#/check) shows who would have to sign.

## Proof

Stellar testnet transactions, on our own copy of Blend with the mainnet pool code. "Refused" means the network recorded the attempt and rejected it.

<!-- proof:start (scripts/proof-table.ts) -->
**The brake on our main test pool**

| What happens | The network's answer | Transaction |
|---|---|---|
| At a normal price nobody can trigger | refused (contract #3) | [46c95432](https://stellar.expert/explorer/testnet/tx/46c9543246cb7cb69e136a9f59efad8726434ece415323ea5c850cd366316377) |
| After a bad price an outsider stops new borrowing | accepted | [0e03b418](https://stellar.expert/explorer/testnet/tx/0e03b4184eca856b9cfcbfc428d890bb6808ae658a088c6474b519da9d4ba32b) |
| The 50,000 tUSDC loan that a dry run still allowed before the stop | refused (contract #1206) | [28db3de8](https://stellar.expert/explorer/testnet/tx/28db3de833c6a8eed15ba8fe1223c2fed37e002f98ef35c0e4ffcbb103f6426e) |
| A supplier still gets money out | accepted | [e8b6aeea](https://stellar.expert/explorer/testnet/tx/e8b6aeea677ababa08c480041186127cfbc3c4c3dfe257fda87f54c0fee18606) |
| An outsider tries to lift the stop | refused (auth invalid_action) | [9cf17d48](https://stellar.expert/explorer/testnet/tx/9cf17d48a4824428fa395a8cc0d4f789df33b84b46d63cfe25878112ec9106fc) |
| After 6 normal prices and about 30 minutes an outsider reopens the pool | accepted | [4ab04a38](https://stellar.expert/explorer/testnet/tx/4ab04a38cc44d16ba0aa3aba89b1848d6e441e36ceec68efbf39ad2710be8fc8) |

**The route for Fixed v2.1**, on our own pool with the same admin contract code as mainnet and a real 4-of-7 multisig

| What happens | The network's answer | Transaction |
|---|---|---|
| A guardian with other owners tries to take a spare admin contract | refused (contract #8) | [2ec5c699](https://stellar.expert/explorer/testnet/tx/2ec5c699d4f859b1dcaf4c14239fe13b464ddc91b5b4f8b9994ec8071eb15eb8) |
| Three of seven signatures try to hand the pool over | refused (contract #5) | [a4fb5c78](https://stellar.expert/explorer/testnet/tx/a4fb5c78dd898afd26709c945ea9a774f9d8daa5cb290e072487686793aad47e) |
| Four signatures complete the hand-over | accepted | [5eae13c9](https://stellar.expert/explorer/testnet/tx/5eae13c947c8d7a223ba336d7405e4cd1ed88fab0afc0499b859e9a42b2645b6) |
| An outsider stops borrowing through the pool's own admin contract | accepted | [fafba131](https://stellar.expert/explorer/testnet/tx/fafba13151df8048877f4b7fcb287cce62ec9a5e0438bd23bc4ba9efd3516df7) |
| The loan after the stop | refused (contract #1206) | [a88355a8](https://stellar.expert/explorer/testnet/tx/a88355a820db1283b2ede53894cd2dc80a83124b573461f72421b8970fd21be4) |
| The owners overrule Firebreak | accepted | [cbb5512c](https://stellar.expert/explorer/testnet/tx/cbb5512cd50dd123da51086c3117d7267fa538c6064ac7c55ac9e65638a06f37) |
| The owners take full control back | accepted | [8f52eec4](https://stellar.expert/explorer/testnet/tx/8f52eec4d48ff69156d77cca646f1f7f33e5c93c0b96db19c013d95bded4c4f7) |

| Contract on testnet | Address |
|---|---|
| Main pool | [CB57TVALZB6MPGGDCLX4HZ4AXZQINMIPZQ5OGBLQOUN5GAKOKW3EU7EA](https://stellar.expert/explorer/testnet/contract/CB57TVALZB6MPGGDCLX4HZ4AXZQINMIPZQ5OGBLQOUN5GAKOKW3EU7EA) |
| Its guardian | [CA4L2JGHNT7H2Q4WCVVJRBSRXJ7TQX5YQAPJNATYFRW6I4JOUSQBZ62L](https://stellar.expert/explorer/testnet/contract/CA4L2JGHNT7H2Q4WCVVJRBSRXJ7TQX5YQAPJNATYFRW6I4JOUSQBZ62L) |
| Its policy engine | [CBQF2NJP2IZ5TRNX34PP7YHB6XZPXPXXCDML5ZLA3C7XGPPOLBT5XTP3](https://stellar.expert/explorer/testnet/contract/CBQF2NJP2IZ5TRNX34PP7YHB6XZPXPXXCDML5ZLA3C7XGPPOLBT5XTP3) |
| Pool behind a status-only admin | [CACS3KGOIPMAA65KDL7XQC3NXTABOZL7FBI2WLGIJ2JV24DGRANO7F5X](https://stellar.expert/explorer/testnet/contract/CACS3KGOIPMAA65KDL7XQC3NXTABOZL7FBI2WLGIJ2JV24DGRANO7F5X) |
| Public sandbox pool | [CDYWEQKTZHGID3XKSQ43YA6VZ5TWHB76NZDAT5GOSLRPVXGEXH3U4LVR](https://stellar.expert/explorer/testnet/contract/CDYWEQKTZHGID3XKSQ43YA6VZ5TWHB76NZDAT5GOSLRPVXGEXH3U4LVR) |
<!-- proof:end -->

`bash scripts/verify.sh` checks the transactions, contracts and code hashes in [deployments/testnet.json](deployments/testnet.json) against the network. `node scripts/race-report.ts` does it for the races below.

## Know this first

- **Testnet only, and unaudited.** There is no Firebreak contract on mainnet.
- **We staged the prices,** and one person holds all seven test keys of the multisig.
- **Nobody at Fixed v2.1 has agreed to Firebreak** or been shown to use it.
- **For that pool we recommend Shadow only:** watch and record. We found no bad price on its feed in 13 months, so nothing shows that a live policy would have helped.
- **On its own it often loses to a prepared attacker,** who won 26 of 40 counted races with one trigger against one attack. A loan that lands first is not stopped.

[More limits](#more-limits).

## Fixed v2.1

**Its owners already set the status by hand.** They did it on [4 November](https://stellar.expert/explorer/public/tx/64c0d59f73b0c8fa428692347022037356cd235a6b2cee3a276a7c64009f0bbe) and [10 November 2026](https://stellar.expert/explorer/public/tx/5dd362339f74f52ecbb6415d81a072a7c4c0943127c1a8c77823559ad524bb06), with four signatures each time. Both calls set it to Active, which allows borrowing. The record doesn't show why, or what the status was before.

**The status is the brake they have.** A Blend pool's price source is fixed at creation, and this pool's admin contract can only set the status. The pool's own check accepts one XLM price step of up to 60%. Below that limit it would be a race, unless [Reflector's own new step limit](docs/DETAILS.md#fixed-v21) is on for this feed, which we don't know. A bigger step is refused for one round, and that is the round Firebreak needs. We made up 1,427 XLM price attacks to test this: 1,267 got a harmful price past the check at some point, and our rule was a full round ahead in 907 of those, level in 240, and too late or silent in 120. [Those are shapes we drew, not probabilities](eval/fixed-v2.1-example.md).

**If it is ever switched on, we suggest level 4.** It stops borrowing and new deposits. Level 2 stops only borrowing, and whoever brings 75% of a pool's backstop, its insurance fund, into the withdrawal queue can lift it. The cost of level 4 is that nobody can add collateral during a freeze.

| Step | Who has to agree | What it gives |
|---|---|---|
| Watch | Nobody. We already do | A record of what the rule would have done |
| Rehearse | Four of seven | The policy in Shadow mode, and a practice hand-over there and back. No power over the pool |
| Switch on | Four of seven | Anyone can freeze the pool when the owners' rule is met |
| Take back | Four of seven | Direct control again, also in the middle of a freeze |

**What the owners give up.** They are no longer the only ones who set the status, and their own calls go through our guardian contract. The hand-over covers every pool behind that admin contract. [The steps](docs/handoff/contracts.md#a-pool-whose-admin-is-a-status-admin-contract).

**False alarms.** The XLM rule we chose also needs a second price to disagree. It had 0 false alarms in the later 303 days, against 4 without. We chose it after seeing the data. [The study](eval/fixed-v2.1-example.md).

**For people who lend there.** [Free alerts](docs/ALERTS.md) and [/api/verdict](https://firebreak-stellar.vercel.app/api/verdict) need no owner. They only warn. Delivery to a real Discord or Telegram is not tested yet.

## How this differs

- **[Price Guard](https://github.com/Plutoski/price-guard)** also puts a breaker on existing Blend pools. It checks the price the pool really uses, so it also catches a broken price adapter. But it has to become the pool's admin, so it can't be installed at Fixed v2.1. Firebreak can.
- **Tools that replace a pool's price source** refuse a bad price before any loan, so there is no race. That is stronger, and it also stops withdrawals at that price, but it only helps new pools.
- **Blend's own check** does as well as Firebreak on a single bad price, with fewer false alarms. Its weak spot is a bad price published twice, as on 22 February: it refuses the first and accepts the second. Firebreak stops borrowing in between.
- **[Hatch](https://github.com/HarK-github/hatch)** gets single depositors out of a pool in trouble and needs no owner. Firebreak stops new loans for the whole pool, but only if the owners install it.
- **[RWA Guard](https://github.com/Khalid-000-ME/RWA-Guard)** freezes a Blend pool when an asset's issuer freezes or claws it back. It is about the issuer's powers, not about a wrong price.

More: [docs/DETAILS.md](docs/DETAILS.md#how-this-compares).

## How it works

1. **The owners hand over the status.** `firebreak-guardian` becomes the pool's admin, or the owner of its status-only admin contract.
2. **They set a policy** for each asset in `firebreak-policy`. It starts in Shadow mode, which only records. Only the owners can make it Active.
3. **Anyone calls `trigger`.** The contract compares the newest price on the raw Reflector feed with the median of the earlier ones, and with second prices if the policy has them.
4. **New borrowing stops** if the evidence is there.
5. **Anyone calls `recover`** after a minimum hold and 6 normal prices in a row. Otherwise the owners decide. Firebreak lifts only a freeze it set.

Each incident stores a [hash of the exact prices and settings](docs/handoff/contracts.md#evidence-hash) the contract used, so anyone can check later why the brake fired. There are no tokens, cooldowns or upgrade functions. Nobody is paid to send the trigger: the owners, or anyone else, must run [the bot](docs/handoff/bot.md). Full rules: [docs/SPEC.md](docs/SPEC.md).

## Results

**The February attack, replayed on Blend's own code.** A reconstruction: the prices, requests and contract code are real, the pool's liquidity is rebuilt.

| Trigger lands after the first bad price | Blocked |
|---|---|
| 0 to 327 s | All three borrows, $10.87M |
| 328 to 406 s | Borrows 2 and 3, $10.86M |
| 407 to 544 s | Borrow 3, $9.86M |
| 545 s and later | Nothing |

The attacker here keeps February's timing. A prepared one is much faster.

### Against a prepared attacker

Counted on testnet, 23 Dec 2026. The attacker signs its loans in advance and sends them on sight of the bad price. These pools have no price check in front.

| Firebreak sends | The attacker sends | Attacker won | Expected by chance |
|---|---|---|---|
| 1 trigger, with the older bot | 1 attack | **10 of 20** | 50% |
| 1 trigger, with the new bot | 1 attack | **16 of 20** | 50% |
| 4 triggers from four accounts | 1 attack | **3 of 20** | 12.5% |
| 4 triggers from four accounts | 4 attacks | **13 of 20** | 50% |

- **Nobody was late.** All 340 attacks and triggers landed in the first ledger after the price. Stellar shuffles the order inside a ledger, so a higher fee doesn't put anyone first.
- **More triggers help only until the attacker sends more too.** So use the pool's check and Firebreak together.
- **February's case, with a price check in front:** Firebreak stopped the loan in 20 of 20 rounds. With only the check, the pool paid in 20 of 20. Our rounds were 60 s apart, February's were 300 s apart.

Rules, costs and gaps: [docs/RACE.md](docs/RACE.md). Every round: [eval/race.json](eval/race.json).

### Two pools, one attack

Two equal pools on testnet, one with Firebreak and one without, read the same price feed. Both get February's three loans at 1/1000 of the amounts. Testnet XLM stands in for USTRY.

<!-- twins:start (scripts/proof-table.ts) -->
| What happens | [Without Firebreak](https://stellar.expert/explorer/testnet/contract/CCC7Z6VA6NH3E2DLTZ3QXBPCESVRK7DLW2IOXVCWAZYGHVGYDOT7S7AR) | [With Firebreak](https://stellar.expert/explorer/testnet/contract/CD5JI5PTR3KWYQUCTBO5YEEGXHRWJXCCC3WIRPVCJ7TF3KNT7DHS23OX) |
|---|---|---|
| Bad price published once, on the feed both pools read: 106.74 after 1.057 | [published](https://stellar.expert/explorer/testnet/tx/83b9a6e8a27ab4b195b767162411ab04b9105a2e9ded2573067ae478496fe88f) | same price |
| An outsider calls `trigger` | nothing to call | [borrowing stopped](https://stellar.expert/explorer/testnet/tx/47238d051f3016dac0d50b0af268ed943d5df3f48208bde8cc856298a89790a4) |
| February loan 1 of 3: 14 sUSDC | [lent](https://stellar.expert/explorer/testnet/tx/80fde77e1bd9299518078771cbe5a28395afbd337df75a39c6b752b42abf450a) | [refused (contract #1206)](https://stellar.expert/explorer/testnet/tx/b760c0f1489ab338b9f8c4a41880d1d47f75f01d5528b1d19c3e7868cca4a02e) |
| February loan 2 of 3: 1000.196704 sUSDC | [lent](https://stellar.expert/explorer/testnet/tx/d4288b61d4514a9b1254077c083aa204e5a1a9fcee9263e43d1da332a2bb8d61) | [refused (contract #1206)](https://stellar.expert/explorer/testnet/tx/ef3f39f074881bf589eb4c4c81a2d5d994c14b80568a7f1f6af3de32af0528ec) |
| February loan 3 of 3: 61249.2783064 sXLM | [lent](https://stellar.expert/explorer/testnet/tx/9ed51a0ab516cdcab4bdd5866bb63d1f0c1bcee579d6a3b329d9f9c9bc9d0356) | [refused (contract #1206)](https://stellar.expert/explorer/testnet/tx/7eecfccceec4747aa7c678b5982db4b9d4a8bd53d5387aaf336b0b172a93df33) |
| **In total** | **lent $10,871.34, refused $0.00** | **lent $0.00, refused $10,871.34** |
| A large but ordinary move, 6.9% in one round: 1.13 after 1.057 | [published](https://stellar.expert/explorer/testnet/tx/42e46c969d44f100196b5e1334f3fb3d3bf566e010d56677e577a1420972cf6a) | same price |
| An outsider calls `trigger` | nothing to call | [refused (contract #3)](https://stellar.expert/explorer/testnet/tx/e6210f26516b3d718e1b0d193800a0cdb178180fa6d0879a472d36b4a126f5bb) |
| An ordinary loan | [lent](https://stellar.expert/explorer/testnet/tx/f4943567c0a2e3cd1202ef70cd94c84758d352229d32c1e9c5e7f8e7963c4394) | [lent](https://stellar.expert/explorer/testnet/tx/83a35761d592275960bffc8c1bcec40440257e427f9119b98ce255a734f7ae07) |

**Here we sent the trigger before the first loan.** It shows what the stop does, not that it always comes in time.

**We also recorded races on the protected pool,** one trigger against one attack. The attacker won 3 of 5: [1 refused](https://stellar.expert/explorer/testnet/tx/e33d837debf706a86effb316015fb881cfbc3efa3d110017cad9a3027d7aa39c), [2 lent](https://stellar.expert/explorer/testnet/tx/40b1a9a4d336cc08f0e8b557c634fadd59a88356cdeea740d48d4834df94ec62), [3 lent](https://stellar.expert/explorer/testnet/tx/38bb213203a9a69eac20ec5d646ec021c31ef1b6fb8530db7d448e5bb369b43c), [4 refused](https://stellar.expert/explorer/testnet/tx/e81e67a312e6cda2f4f4967ae4f77a5eb2a4214db4dfeda0958c7dc1a191ec13), [5 lent](https://stellar.expert/explorer/testnet/tx/874d97b50ad975e6b5af312f0aca7e081e01e386d41aaf75248cf1986ed4077d). These rounds are a demonstration. The 80 counted rounds in the table above are the measurement.
<!-- twins:end -->

Run it yourself, with no key: `bash scripts/try-twins.sh`.

### Other results

**Ten months of real prices, YieldBlox's six assets.** 9 freezes: the known attack, 3 other bad prices and 5 false alarms. New borrowing would have been off for 33 asset-hours. We fixed the numbers on earlier data, but knew about the attack when we designed the rule.

**Where it fails.** It misses slow climbs, most 7% steps every 55 minutes, and a jump after 100 minutes of silence. Without a second price, 26 of 44 assets fail our fit test, because thin markets trip too often.

All results: [eval/README.md](eval/README.md).

## The other opened pools

Our [mainnet census](docs/DETAILS.md#all-six-opened-pools) of 23 Dec 2026 (UTC) covers six opened Blend pools. It leaves out a seventh, Spectra PTs, which holds $10 and has an admin contract we didn't analyse. Five of the six could install Firebreak: four by signature and YieldBloxV2 by a vote of about 7 days. We don't know whether the keys are still held. FixedV2 can't: its admin key is locked. In all but Fixed v2.1 borrowing is off, so a brake has nothing to stop today. A new pool can install it before it opens.

## Run it yourself

See the [operations guide](docs/OPERATIONS.md) for restart-safe SQLite monitoring, incident escalation, the local failover benchmark and the new DAO review prototype. The Resilience Lab also offers historical replay and measured local results.

**New local demo.** Open `/#/risk` to compare captured XLM prices and Stellar bid depth. A separate [experimental adapter](contracts/firebreak-native) checks two prices and a trusted depth report during a new Blend pool's price read. This adapter has only run locally. It does not change the deployed guardian.

See the [three-minute presentation](docs/PRESENTATION.md), [data and contract guide](docs/RISK-AND-NATIVE.md) and [test checklist](docs/VERIFICATION.md).

Open **Resilience Lab** at `/#/resilience` on the local web app to model duplicate alarms, outages, recovery and loan timing. See the [threat model and operator guide](docs/RESILIENCE.md).

Needs rustup and Node 22.18 or newer, on Linux, macOS or Windows (Git Bash).

```sh
bash scripts/verify.sh                                        # online: the IDs, transactions and code hashes of our deployment
cargo run --locked -q -p firebreak-watcher -- replay-feed     # offline: the February prices through the bot
cargo test --locked -p firebreak-core -p firebreak-guardian -p firebreak-policy -p thin-market-oracle
```

Expected output: [JUDGE.md](JUDGE.md#ten-minutes). Other commands and the reproducible build: [docs/DETAILS.md](docs/DETAILS.md#run-it-yourself).

## More limits

- It doesn't catch slow drift, or a feed that is wrong for more than half its window without a second price.
- A freeze doesn't stop liquidations or withdrawals. While a bad price lasts, someone who already has a loan can take good collateral out. A brake can't prevent that; a price source that refuses the bad price can.
- On thin markets one cheap trade can force a false freeze.
- A contract admin must be able to hand its role over, or be the exact status-admin code Fixed v2.1 has.
- It doesn't reopen a frozen pool. Blend decides which statuses it accepts.

Every claim with its file or command: [CLAIMS.md](CLAIMS.md). Review findings and all limits: [SECURITY.md](SECURITY.md). Folders: [docs/DETAILS.md](docs/DETAILS.md#layout).

MIT licence.
