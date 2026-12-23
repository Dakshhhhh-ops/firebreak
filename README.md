# Firebreak for Blend pools: an oracle brake

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit), December 2026. Judges: [JUDGE.md](JUDGE.md) is a three-minute tour.

**What broke.** On 22 Feb 2026 one bad price let an attacker borrow about $10.87M from YieldBlox, a pool on the Stellar lending protocol Blend. The pool's owners needed about 7 days to change anything.

**What this does.** A pool's owners decide in advance what counts as a bad price. When one appears on-chain, anyone can stop new borrowing. The contract checks the price itself. People can still withdraw and repay.

**Which real pool could use it.** Fixed v2.1. Of the six opened Blend pools we found, it is the largest and the only one with borrowing on: $94.17M supplied and $12.50M borrowed on 23 Dec 2026. Four of its owners' seven signatures could install Firebreak. They have not agreed to.

**Try it.** [Attack a test pool, then stop it](https://firebreak-stellar.vercel.app/#/live). One button, no wallet, about a minute.

**Check it.** Every line below links to a transaction. [Check any Blend pool](https://firebreak-stellar.vercel.app/#/check) reads mainnet and shows who would have to sign.

## Proof

Real Stellar testnet transactions, on our own copy of Blend that runs the mainnet pool code. "Refused" means the network recorded the attempt and rejected it.

<!-- proof:start (scripts/proof-table.ts) -->
**The brake on our main test pool**

| What happens | The network's answer | Transaction |
|---|---|---|
| At a normal price nobody can trigger | refused (contract #3) | [79b30b2d](https://stellar.expert/explorer/testnet/tx/79b30b2d680ab6cb1419755f721ed79b522c82f8a0627b8e76c2d99c9c013b2f) |
| After a bad price an outsider stops new borrowing | accepted | [a281bed5](https://stellar.expert/explorer/testnet/tx/a281bed5e08352448551b761e6bbb15882f3170495bc8b16369c5a65056980a0) |
| The same 50,000 tUSDC loan that worked before | refused (contract #1206) | [0a45b8c7](https://stellar.expert/explorer/testnet/tx/0a45b8c7667308594bfe6e6faa7d26f228f8033d4012588c3b4eebf0a30f95dc) |
| A supplier still gets money out | accepted | [b0b88dd8](https://stellar.expert/explorer/testnet/tx/b0b88dd8dc1132cb75ddb8f7493e4c3ad0cd03182fbbb827cdbcd0c82513405e) |
| An outsider tries to lift the stop | refused (auth invalid_action) | [ec6afcbb](https://stellar.expert/explorer/testnet/tx/ec6afcbb28d3f673ad4a983ea63e3bd6a8379c9947c60adb90c2f1076f15009a) |
| After 6 normal prices and about 30 minutes an outsider reopens the pool | accepted | [fba3ca04](https://stellar.expert/explorer/testnet/tx/fba3ca042b2c45d0bac9b84c5509ee119823b89a3ddb33167a3e781891a4abbc) |

**The route for Fixed v2.1**, on our own pool with the same admin contract code as mainnet and a real 4-of-7 multisig

| What happens | The network's answer | Transaction |
|---|---|---|
| Three of seven signatures try to hand the pool over | refused (contract #5) | [0ba76121](https://stellar.expert/explorer/testnet/tx/0ba761210f8820db1306809b85cad97b5e16534c51e5bdee26680eb33120b937) |
| Four signatures complete the hand-over | accepted | [26551c02](https://stellar.expert/explorer/testnet/tx/26551c02a1535aeb49b3cbce78e506ecb0e114f18dcee98f940892a93da566b4) |
| An outsider stops borrowing through the pool's own admin contract | accepted | [b12a2bdd](https://stellar.expert/explorer/testnet/tx/b12a2bdd43dd1c3ffc6c2266a09cf72ad0f5f07f6d15035cea48ffc0b6897de6) |
| The loan after the stop | refused (contract #1206) | [558d4f8f](https://stellar.expert/explorer/testnet/tx/558d4f8f576e1391296eb4dc2199e14461ffa63d8e5e1a639eb4f3d90c7af67d) |
| The owners overrule Firebreak | accepted | [3c422321](https://stellar.expert/explorer/testnet/tx/3c42232194ec0e28efa2ba36bdb1c203c50eac2b14e2cbc6bab8de7f658796a9) |
| The owners take full control back | accepted | [4a81436d](https://stellar.expert/explorer/testnet/tx/4a81436dd1b643e60e53b0d4496cb9402861c53f1bbe5e0a5f8487cb223d3abb) |

| Contract on testnet | Address |
|---|---|
| Main pool | [CD6WEWIWMJA27JKMIHT3W3OS3ZVW2OOE5NOK7DU62PZO3SLVSRDNZQKQ](https://stellar.expert/explorer/testnet/contract/CD6WEWIWMJA27JKMIHT3W3OS3ZVW2OOE5NOK7DU62PZO3SLVSRDNZQKQ) |
| Its guardian | [CD53IXJHCNUA32PXA7TYOY4AOBHBZOPDSKLOXGHSEUBH2PB2CYMDOQ55](https://stellar.expert/explorer/testnet/contract/CD53IXJHCNUA32PXA7TYOY4AOBHBZOPDSKLOXGHSEUBH2PB2CYMDOQ55) |
| Its policy engine | [CBVXE2TV4SFFZQYIWPAFCT4M3JKUK2HKWAY6ALXRWQHDOMAT2TGXFXRX](https://stellar.expert/explorer/testnet/contract/CBVXE2TV4SFFZQYIWPAFCT4M3JKUK2HKWAY6ALXRWQHDOMAT2TGXFXRX) |
| Pool behind a status-only admin | [CCUX2UGVYK6MGQ6IBAUETOZKVBG6P27VSECYQZTWK2TGZGJXJW64BVKV](https://stellar.expert/explorer/testnet/contract/CCUX2UGVYK6MGQ6IBAUETOZKVBG6P27VSECYQZTWK2TGZGJXJW64BVKV) |
| Public sandbox pool | [CAELNJJ6Q3F7CYNHJHAP3KO74ZHVVOXIQFYRIZN2EZWPAHLJOXDJYGU5](https://stellar.expert/explorer/testnet/contract/CAELNJJ6Q3F7CYNHJHAP3KO74ZHVVOXIQFYRIZN2EZWPAHLJOXDJYGU5) |
<!-- proof:end -->

`bash scripts/verify.sh` checks these and every other recorded transaction, contract and code hash against the network.

## Know this first

- **Testnet only, and unaudited.** There is no Firebreak contract on mainnet.
- **We staged the prices** in the proof and on the test pools, and one person holds all seven test keys of the multisig.
- **Nobody at Fixed v2.1 has agreed to Firebreak** or been shown to use it.
- **For that pool we recommend Shadow only:** watch and record, never act. Its feed had no bad price that we could find in 13 months, so nothing shows that a live policy would have helped.
- **It has to be triggered in time.** It can't stop a loan that lands before the trigger.

The other limits are [further down](#more-limits).

## Fixed v2.1

**Its owners already set the status by hand.** The same 4-of-7 group set the pool's status on [4 November](https://stellar.expert/explorer/public/tx/64c0d59f73b0c8fa428692347022037356cd235a6b2cee3a276a7c64009f0bbe) and [10 November 2026](https://stellar.expert/explorer/public/tx/5dd362339f74f52ecbb6415d81a072a7c4c0943127c1a8c77823559ad524bb06), with four signatures each time. Both calls opened borrowing. The ledger doesn't say why, or what the status was before.

**The status is the brake they have.** A Blend pool's price source can't be changed after the pool is created. This pool's admin is a contract that can only set the status.

**The gap.** The pool's own check accepts one XLM price step of up to 60%.

| Step | Who has to agree | What it gives |
|---|---|---|
| Watch | Nobody. We already do | A record of what the rule would have done at each new price |
| Rehearse | Four of seven | The policy on-chain in Shadow mode, and a practice hand-over there and back. Firebreak gets no power over the pool |
| Switch on | Four of seven | Anyone can stop new borrowing when the evidence trips the owners' policy |
| Take back | Four of seven | Direct control again, also in the middle of a freeze |

**What the owners give up.** They are no longer the only ones who set the status, and their own status calls go through our guardian contract. The hand-over covers every pool behind that admin contract. Firebreak gets no power over reserves, prices or other settings. [All of it, with the steps](docs/handoff/contracts.md#a-pool-whose-admin-is-a-status-admin-contract).

**False alarms.** The XLM rule we chose for this pool also needs a second price to disagree. It had 0 false alarms in the later 303 days, against 4 without the second price. We chose it after seeing the data. [The study](eval/fixed-v2.1-example.md), [our live log](eval/live-shadow-fixed-v2.1.jsonl) and [more detail](docs/DETAILS.md#fixed-v21).

## How this differs

**[Price Guard](https://github.com/Plutoski/price-guard)** also puts a breaker on existing Blend pools that anyone can trip.
- **What it does better:** it checks the price the pool is really using, so it also catches a broken price adapter. It reads three live oracle networks on testnet. Its replay shows the February loans on three pools side by side, each linked.
- **What differs:** it becomes the pool's admin, so it can't be installed where the admin is a status-only contract, like Fixed v2.1's. It needs at least two price sources. Firebreak can judge a feed by its own history alone, and take a second price where one exists. The XLM rule we chose for Fixed v2.1 does take one. Firebreak's owners also keep their other Blend powers while it is installed.

**Tools that replace a pool's price source** refuse a bad price before any loan, so there is no race to win. That is stronger than a brake. But a Blend pool's price source is fixed at creation, so they help new pools.

**Blend's own check** compares each price with the one before. On a single bad price it does as well as Firebreak. Firebreak adds something when the bad price is published twice, as on 22 February, or climbs in steps, or when the check is off.

Oracle Shield and Stellar's own security guidance are covered in [docs/DETAILS.md](docs/DETAILS.md#how-this-compares).

## How it works

1. **The owners hand over the status.** `firebreak-guardian` becomes the pool's admin, or the owner of its status-only admin contract. The owners command the guardian.
2. **They set a policy** for each asset in `firebreak-policy`. It starts in Shadow mode, which only records. Only the owners can make it Active.
3. **Anyone calls `trigger`.** The contract compares the newest price on the raw Reflector feed with the median of the earlier ones, and with second prices if the policy has them.
4. **New borrowing stops** if the evidence is there. Withdraw and repay keep working. A policy can choose to stop new deposits too.
5. **Anyone calls `recover`** after a minimum hold and 6 normal prices in a row. Otherwise the owners decide. Firebreak lifts only a freeze it set.

There are no keepers, tokens, cooldowns or upgrade functions. Full rules: [docs/SPEC.md](docs/SPEC.md).

## Results

**The February attack, replayed on Blend's own code.** Two identical pools, one with Firebreak. It is a reconstruction: the prices, requests and contract code are real, the pool's liquidity is rebuilt.

| Trigger lands after the first bad price | Blocked |
|---|---|
| 0 to 327 s | All three borrows, $10.87M |
| 328 to 406 s | Borrows 2 and 3, $10.86M |
| 407 to 544 s | Borrow 3, $9.86M |
| 545 s and later | Nothing |

**Ten months of real prices, YieldBlox's six assets.** 9 freezes: the known attack, 3 other bad prices and 5 false alarms. New borrowing would have been off for 33 asset-hours. We fixed the numbers (19 prices, 7.5%) on earlier data before this run, but we knew about the attack when we designed the rule.

**Our bot on testnet** triggered 5 s after the bad price in all five runs of 23 Dec 2026. In the run before, the first of five took 40 s.

**Where it fails.** It misses slow climbs, most 7% steps every 55 minutes, and a jump after 100 minutes of silence. Without a second price, 26 of 44 assets fail our fit test, because thin markets trip too often.

Everything, misses included: [eval/README.md](eval/README.md). An example for [Etherfuse's pool](eval/etherfuse-example.md) found only weak evidence.

## All six opened pools

From our mainnet census of 24 Dec 2026, read on 23 Dec at 19:14 UTC. Dollar values use each pool's own price source.

| Pool | Status | Supplied | Borrowed | Can install | Why |
|---|---|---|---|---|---|
| FixedV2.1 | Active (0) | $94,167,672 | $12,501,945 | Yes | The owner of its admin contract can pass that ownership to the guardian, with 4 of 7 signatures |
| FixedV2 | On-Ice (3) | $9,175,504 | $56,363 | No | The admin key is locked. No signer has a weight above 0, so nobody can sign |
| Orbit | Frozen (4) | $190,102 | $189 | Yes | The admin account has enough signer weight |
| YieldBloxV2 | On-Ice (3) | $114,847 | $35,203 | Yes | Through a governor vote of about 168 h |
| Etherfuse | Frozen (4) | $13,902 | $1,210 | Yes | The admin account has enough signer weight |
| Forex | Frozen (5) | $312, XLM only | $0, XLM only | Yes | The admin account has enough signer weight |

- **Where borrowing is off,** a brake has nothing to stop today. The use is that when borrowing comes back, it comes back with a brake.
- **A new pool** can install it at setup, before it opens.
- **"Can" is about signatures.** It doesn't show that anyone still holds the keys.

Backstops, what Blend would accept now, and five more pools: [docs/DETAILS.md](docs/DETAILS.md#all-six-opened-pools).

## Run it yourself

Needs Rust (the version in `rust-toolchain.toml` installs itself through rustup) and Node 22.18 or newer. These work on Linux, macOS and Windows Git Bash:

```sh
bash scripts/verify.sh                                        # online: every testnet ID, transaction and code hash
cargo run --locked -q -p firebreak-watcher -- replay-feed     # offline: the February prices through the bot
cargo test --locked -p firebreak-core -p firebreak-guardian -p firebreak-policy -p thin-market-oracle
```

Expected output and times are in [JUDGE.md](JUDGE.md#ten-minutes). The other commands, the `make` targets and the reproducible build are in [docs/DETAILS.md](docs/DETAILS.md#run-it-yourself).

## More limits

- It is not better than Blend's own check on a single bad price.
- It doesn't catch slow drift, or a feed that is wrong for more than half its window without a second price.
- It doesn't stop liquidations at a wrong low price. Blend has no status that does.
- On thin markets one cheap trade can force a false freeze. Withdraw and repay stay open.
- It can't be installed where the admin key is locked, like FixedV2. A contract admin must be able to hand its role over, or be the exact status-admin code Fixed v2.1 has.
- It doesn't reopen a frozen pool. Blend decides which statuses it accepts.

Every claim maps to a file or command in [CLAIMS.md](CLAIMS.md). Review findings and the full list of limits are in [SECURITY.md](SECURITY.md).

## Layout

| Folder | What |
|---|---|
| `contracts/firebreak-core` | The pure decision rule, shared by contract, bot, evaluation and replay |
| `contracts/firebreak-guardian` | The pool's admin |
| `contracts/firebreak-policy` | The policy engine: `trigger`, `recover`, `resolve` |
| `contracts/fixtures/thin-market-oracle` | The test price feed |
| `crates/watcher` | The trigger bot (`firebreak-watcher`) |
| `crates/backfill`, `crates/replay-lab` | Evaluation and replay |
| `packages/web` | The dashboard |
| `packages/sdk`, `packages/census`, `scripts/` | Chain tools, mainnet census, deploy and verify |

MIT licence.
