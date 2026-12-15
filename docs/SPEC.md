# Firebreak v3: the emergency lane for governed Stellar pools and vaults

**Projected score: 93/100**, up from 85 (red team with fixes applied). Every change below comes from re-reading the upstream source, live mainnet reads on 16 Dec 2026, and sourced pages. Wherever something is not verified, it says so.

---

## 0. Pitch (v3)

On 22 Feb 2026 the YieldBlox Blend v2 pool lost over $10M. The only key that could pause it was a soroban-governor DAO with a delay of 34,560 + 51,840 + 34,560 ledgers. We re-read those settings live from mainnet on 16 Dec 2026, and they are unchanged.

Script3 then spent five days repaying lenders by hand. Its public remediation data lists:
- 476 USDC loss rows, 127 XLM loss rows and 61 EURC loss rows
- 156 backstop depositor rows
- three contracts that expose the DeFindex Blend-strategy interface

xBull froze its own vaults the same day, by hand.

**Firebreak gives a governed pool or vault an emergency lane.**
- **Anyone can trip it** when the evidence can be checked on-chain.
- **Keepers can trip it** with a quorum when it can't.
- **The trip can only do one thing:** set Admin_On_Ice, which stops new borrows while withdraw and repay stay open.
- **Everything else stays with the DAO**, behind its timelock.

**One vote, or for a DeFindex vault one Manager transaction, buys a one-ledger emergency lane.**

---

## 1. Facts in the current scope that are WRONG or need changing

| # | Current scope says | What the source / chain shows | Fix |
|---|---|---|---|
| F1 | Watchers may set level ∈ {2,3,4} (scope 4.2, 4.3, 6.3) | `set_status(3)` is **not sticky**. `update_status()` is permissionless. For a pool at status 3 with a healthy backstop (q4w < 30%, threshold met), it sets status **1 (Active)**. So the attacker can undo a level-3 freeze in the next ledger. Admin status 2 can only be raised to 5 by q4w ≥ 75%. Status 4 makes `update_status` panic. Source: blend-contracts-v2 `pool/src/pool/status.rs`, `execute_update_pool_status` | The emergency lane allows only **2 and 4**. Remove 3 everywhere. Add a test: "attacker calls update_status after level-3 → pool returns to 1" (documents why 3 is banned) |
| F2 | Escalate-only means `level > current pool status` (scope 4.2) | Status numbers don't sort by severity. 3 (On_Ice) is less sticky than 2 (Admin_On_Ice). Both v2 pools read on 16 Dec are at **status 3**, so a numeric check would *block* the protective move 3→2 | Use a severity map: {0,1}=active, {2,3}=on-ice, {4,5}=frozen, 6=setup. Allow `2` when current ∈ {0,1,3}, and `4` when current ≠ 4. Add a proptest |
| F3 | "Blend v2 pool exposes no admin getter we rely on, so admin is read off-chain … and attested by quorum" (scope 4.4) | `fn get_admin(e: Env) -> Address` is in the v2 pool contract (`pool/src/contract.rs`). DeFindex vault has `get_emergency_manager()` | `attest_coverage` becomes **trustless and on-chain**: the registry calls `pool.get_admin() == guardian` / `vault.get_emergency_manager() == guardian` itself. Drop the attestor quorum |
| F4 | idea-B: "Oracle Shield's SCF page lists monitoring only" | The SCF #43 submission (awarded $120K) describes "an oracle risk monitoring and **circuit-breaker** infrastructure layer". Tranche 1 is a "Soroban circuit-breaker contract v0.1" on testnet, and Tranches 2–3 add "emergency pause logic/controls". It "does not replace price feeds"; protocols query a health interface. No repo URL is public, and no Blend/DeFindex integration is named | Reposition (section 4). Firebreak can **consume** a health interface like this as a signal. It differs because it uses the admin lever that *existing, immutable* pools already have, with no code change to the pool |
| F5 | The reference set includes Chainlink and Pyth as price references (scope 6.1) | Stellar docs: the Chainlink Data Feeds proxy is **not SEP-40** (`latest_round`/`get_round`, 18 decimals). Pyth on Stellar is **pull** and "receiving the data feeds requires a subscription". RedStone has a SEP-40 contract (push model; heartbeat typically 12–24h) | References on-chain: Reflector Pulse + RedStone SEP-40. Chainlink gets a dedicated adapter (`latest_round`). Pyth is off-chain only, and only if a free tier exists; otherwise "not used". RedStone staleness is per source (its heartbeat can be hours) |
| F6 | The thin-market fixture "mimics Reflector's VWAP of the last trade" | Reflector's stellar-connector (v4.3.x, Oct–Nov 2026) builds a VWAP from 1-minute periods of **SDEX trades plus AMM pool reserves** (Aqua, SushiSwap V3, classic LPs) with a pool floor `minBaseVolume: 100`. The Feb-2026 incident predates AMM inclusion (added in commits from Aug–Oct 2026) | Label the fixture "**Feb-2026 Reflector behaviour (SDEX trades only)**". Don't claim it models today's feed. Today a thin SDEX print can be diluted by AMM reserves; say so in LIMITATIONS |
| F7 | (implicit) Reflector reads are free on-chain | Reflector now ships **Pulse** (free, 5-minute) and **Beam** (prepaid XRF). Mainnet SDEX feed `CALI2BYU…` reads live: `version` 7, `resolution` 300, `decimals` 14, base = USDC SAC, `lastprice(XLM)` works with no access purchase, and `tracked_until` is absent, so it is **Pulse, free**. The CEX feed `CAFJZQWS…` is the README's Beam example. `twap`/`x_*` moved out of the contract into an external lib | Only read Pulse feeds on-chain. Compute TWAP from `prices(asset, n)` ourselves |
| F8 | DeFindex `rescue` keeps funds in the vault (correct), and the guardian as EmergencyManager is "watchers can never thaw" | Correct, but the EmergencyManager role can **also call `unpause_strategy`**, and only the Manager can call `set_emergency_manager`. `rescue` = unwind the whole strategy (a withdraw from the Blend pool), zero the report, then pause | The guardian exposes no unpause on the watcher lane (governance only). Document that `rescue` withdraws from the pool. That is fine on an On_Ice pool, where withdraw stays open, but it can fail if utilization is 100% |
| F9 | Registry/attestor and P27 tests use `try_invoke_contract_check_auth` (implied) | Delegate-auth docs: "Testing delegated auth via `env.try_invoke_contract_check_auth` is not supported", so use `env.set_auths` with a wrapper call | Change the P27 test harness |
| F10 | Pool-wide note: borrow blocked under status > 1 | Confirmed, and **flash loans are gated too**: `execute_submit_with_flash_loan` calls `require_action_allowed(Borrow)` | Add a flash-loan-blocked integration test (an attacker cannot get around On_Ice) |

**Confirmed correct** (re-read in source today):
- `set_status` requires admin auth. Statuses 2 and 3 need q4w < 75%. Status 4 can always be set. Status 0 needs threshold met and q4w < 50%.
- Borrow (4) and auction cancellation (9) are blocked at status > 1. Supply (0, 2) is blocked at status > 3. Withdraw and repay are never blocked.
- The admin moves through `propose_admin` → `accept_admin`, and the proposed admin must authorize the accept.
- `update_pool` takes only take-rate, max_positions and min_collateral, so it cannot change the oracle.
- soroban-governor: the council can only cancel non-council proposals and propose upgrades. It has no emergency execute.
- DeFindex: `rescue`, `pause_strategy` and `unpause_strategy` accept the EmergencyManager or the Manager.
- P27 `get_delegated_signers`/`delegate_auth` exist since soroban-sdk v27 (CAP-71). Their input is unsanitized, and client simulation is "still under development".

**Still unverified:**
- the Reflector testnet Pulse address after the 16 Dec reset
- P30 millisecond timestamps
- whether `stellar snapshot create --ledger 61340351` succeeds for Feb 2026

---

## 2. New verified ground truth (live mainnet reads, ledger 66015084, 16 Dec 2026)

These come from `simulateTransaction` against `https://mainnet.sorobanrpc.com` and Horizon. They are reproduced by `make census` (new).

| Pool | Admin | Admin type | Emergency delay | Status | q4w | Oracle |
|---|---|---|---|---|---|---|
| YieldBlox v2 `CCCCIQSD…OGYFS` | `CANSYFVM…A6FQ` | soroban-governor (`settings()` answers) | vote_delay 34,560 + vote_period 51,840 + timelock 34,560 = **120,960 ledgers** (grace 120,960) | **3** | 42.4% | adapter `CD74A3C5…MXXR` |
| Fixed v2 `CAJJZSGM…YBXBD` | `GAX2VVWV…NJMPC` | classic account, **master weight 0, no other signers, thresholds 0** (Horizon) | **none**: the admin appears unable to sign. This is an interpretation, so verify on testnet with an identical account config | **3** | 6.9% | `CCVTVW2C…POATS` |

- Backstop v2 `reward_zone()` returns **[]**. DefiLlama on 16 Dec: Blend Pools V2 TVL **$93.36M**, Blend Backstop V2 **$0**, DeFindex **$17.07M**.
- **What this means.** Both flagship v2 pools are On_Ice (status 3) right now. That is the backstop-driven status, which **anyone can flip back to Active with `update_status()` once the backstop threshold is met again**. At that moment, one pool's only admin needs about 120,960 ledgers to act, and the other has an admin that appears locked.
- **Pitch line:** "Before these pools reopen, they need the emergency lane SDF asks for."
- **Do not claim** that a reopening is planned. No source was found.
- **Addressable-market honesty:** pools with a locked admin **cannot adopt Firebreak**. The risk page says "no emergency lane possible" for them, which is itself useful disclosure.
- **Which pools are counted:** the census lists only pools reachable from the backstop or blend-utils `mainnet.contracts.json`. Other v2 pools exist on the factory but were not enumerated, because RPC event retention is about 7 days. Firebreak's census job enumerates them with a Horizon/archive backfill and publishes the full table.

---

## 3. Per-criterion: what costs points → the change that wins them back

### Working product: 26 → 28 / 30

| Costs points now | Change |
|---|---|
| A level-3 freeze can be undone by `update_status()` (F1). A judge who reads Blend source sees a broken lane | Lane = {2, 4} only. The testnet arena includes "attacker calls update_status after freeze → still 2", with its tx hash |
| The numeric escalate check blocks 3→2 on real pools (F2) | Severity map. The census shows both real pools are at 3, and the arena demo starts the protected pool at 3 to prove 3→2 works |
| Coverage relies on off-chain attestors (F3) | `registry.attest_coverage(target)` reads `get_admin`/`get_emergency_manager` on-chain. A judge calls it and sees `Covered` or `NotCovered`, with no trust needed |
| A long feature list where any unconfirmed item counts as "not done" | **Claims ledger**: `CLAIMS.md` lists every README claim with its `make verify` line or tx hash. If a claim has no check, it is not made. Narrator, alert sinks and the docs site stay, but are marked "auxiliary, not claimed" |
| No real mainnet artifact a judge can re-derive | **`make census`** (read-only): live admin type, governance delay, status, q4w, oracle and coverage for every enumerated v2 pool and DeFindex vault, diffed against the committed `census-2026-12-16.json` |
| Replay fidelity is still the main risk | Keep the fidelity assert and the labelled-recompute fallback. Add a **third layer that cannot fail for host reasons**: the **"price-path re-enactment"**. Deploy the vendored Blend v2 WASM in Env with the real reserve configs from the snapshot. Feed the oracle the **real decoded `set_price` values** from L315 and L367. Replay the attacker's real request vectors with the real amounts, then show baseline vs guarded. This is distinct from parallax's demo tokens and demo feeds, because the prices, amounts and configs come from chain |

Not 30: fidelity on an SDK-30 host for Feb-2026 state is still unproven, and no guardian runs on a mainnet pool we don't own.

### Innovation: 21 → 23 / 25

| Costs points now | Change |
|---|---|
| Reads as "another oracle guard" (parallax, tenor, stellar-guarded-feed, safe-oracle, Oracle Shield) | Lead with the **governance-latency gap**, measured live on mainnet, plus SDF's ask for decentralized protocols: "technical safeguards that don't need someone on call". Firebreak doesn't touch the price path; it is the lever on the *admin* path |
| Keeper quorum = trusted operators | **Hero feature: a permissionless trip that checks its evidence on-chain.** `policy_oracle.check(pool, asset)` reads the pool's own oracle, `lastprice` plus `prices(asset, N)` history (Reflector Pulse interface, verified). It trips when the current price deviates more than X from the **median of the last N records of the same feed**, and/or from ≥1 independent SEP-40 reference where one exists. **Anyone** can call `permissionless_trip(pool)`, and the contract re-checks the condition. For YieldBlox, the L367 print sits about 100x above the 00:10 and earlier windows (DK27ss PoC: 00:10 normal; 00:15 and 00:20 poisoned). Whether a 12-record median would have tripped at L315 or L367 **is decided by the replay test**, and no claim is made before then. Keepers stay as backup for signals that can't be checked on-chain (SDEX trade notional, AMM accounting) |
| Circuit breakers are a known idea (ERC-7265) | The new part on Stellar is combining (a) attachment to existing immutable pools through the admin role, (b) a lane limited to sticky statuses 2/4, proven against Blend's own `update_status` semantics, (c) a trip anyone can fire, verified on-chain against the feed's own history, and (d) a fidelity-checked counterfactual of a real exploit |
| P27 looks decorative | Keep the P27 account variant only for multisig/passkey admins, and say plainly that the proxy path is the core |

### Market fit: 21 → 23 / 25

| Costs points now | Change |
|---|---|
| Adoption needs a 7-day DAO vote | **Lead adoption with DeFindex.** A vault Manager makes the guardian the EmergencyManager in **one tx** (`set_emergency_manager`, which requires the Manager role, verified in `access.rs`). No vote is needed. The Blend governor path (ready proposal JSON) is second |
| No named real user with evidence | Sourced evidence, with no invented quotes (section 5): Script3's remediation repo; xBull's same-day manual freeze; three loss-row contracts that expose the DeFindex Blend-strategy interface (`asset`, `get_keeper`, all with keeper `GC7LSNNC…JGCP`; the USDC one shows 159,842.96 USDC total_loss); DeFindex TVL $17.07M; Blend v2 pools holding $93.36M with backstop $0 |
| A funded competitor exists (Oracle Shield, $120K SCF #43) | Position it as complementary: Firebreak's keepers can use its health status as one signal class. Firebreak is the open response contract that existing pools can adopt without changing their code |
| Risk page is ad hoc | Make the public risk page follow **SDF's "User transparency" list field by field**: privileged roles and upgrade paths, external dependencies and what their failure means, backstop status, incident history, and known risks. For each real pool it is generated from the census |
| Not claimed: any signed operator, LOI or conversation. Keep it that way | **Distribution plan, stated as a plan:** post the ready proposal JSON to the YieldBlox governor's proposal flow (not submitted on mainnet by us), open an issue or discussion on paltalabs/defindex offering the EmergencyManager integration, and apply to SCF afterwards. None of these is claimed as done |

Not 25: there is no adopting operator yet. Blend v2 activity is reduced (backstop $0), and locked-admin pools can't adopt.

### Code quality: 17 → 19 / 20

| Costs points now | Change |
|---|---|
| Logic errors F1/F2/F3 | Severity map + proptest ("watcher lane never produces status 0, 1 or 3; never lowers severity"), an `update_status`-revert test, and an on-chain coverage check |
| Interfaces assumed | Pin interfaces verified on 16 Dec: Reflector Pulse (`lastprice`, `prices`, `resolution`, `decimals`, `base`), the Chainlink proxy (`latest_round`), RedStone SEP-40, and the DeFindex strategy (`asset`, `get_keeper`, `balance`). Add an interface-probe test against recorded RPC responses |
| Decoding `set_price` txs for the backfill | Since Reflector v3 the contract emits **price update events** (commit "Add price update events"). Consume events where in RPC retention, and decode txs only for older history |
| P27 test harness | `env.set_auths` + wrapper (F9) |
| A wide multi-language surface | Fewer moving parts. Merge `firebreak-guardian-account` policy logic into `firebreak-core` (already planned). Add a flash-loan test (F10) |

Not 20: security-critical, unaudited code.

**Total: 28 + 23 + 23 + 19 = 93** (before → after: 26/21/21/17 = 85 → 93).

---

## 4. Differentiation from parallax and tenor (and the other neighbours)

| | parallax (threat 7) | tenor (threat 6) | Firebreak v3 |
|---|---|---|---|
| Where it sits | The **price path**: a SEP-40 median wrapper a pool must use **as its oracle when the pool is created** | **Inside its own credit router**: `guard_report()` tightens or pauses *its own* Borrow-to-Pay | The **admin path** of an *existing* pool or vault. It needs no change to the pool, the oracle or the router |
| Can it protect the YieldBlox pool today? | No. `update_pool` cannot change the oracle (verified) | No. Only flows that route through tenor's router are guarded, while direct `pool.submit` borrows bypass it | Yes, after one governor vote (`propose_admin` → guardian `accept_admin`) |
| Signals | Multi-feed spread + baseline jump | NAV staleness/divergence, single class | Price vs the feed's **own on-chain history** (permissionless), plus thin print, abnormal borrow, collateral jump, q4w, admin/WASM change and AMM accounting (keepers, two-class rule) |
| What it stops | Its own price answer (returns `None`) | Its router's borrows | **Every** borrow path on the pool, including direct `submit`, `submit_with_allowance` and `flash_loan`, via status 2. DeFindex strategy pause/rescue |
| Replay | 11 steps on testnet with **demo tokens and demo feeds** (its README says so) | None (no IDs at review) | Fidelity-checked replay of real Feb-2026 state + a price-path re-enactment with the real decoded prices and amounts |
| Governance model | 24h timelock on its own settings | n/a | A watcher/anyone lane that can only make a pool safer; the DAO keeps everything else |

One-line separator for the README: **"Parallax and tenor change what price a pool sees. Firebreak changes how fast a pool's owner can stop it, for the pools already live."** Both are credited, and either can serve as a reference source.

**Also nearby (credit them, don't fight them):**
- **safe-oracle** (crates.io, owner Sahveli01, v0.3.0 on 2026-06-02): a consumer-side Reflector guard library with a per-asset circuit breaker. It needs code in the consuming contract.
- **Oracle Shield** (SCF #43): a health interface protocols must query.
- **SDF CAP-77 "quorum freeze"**: validators quarantine accounts or balances "in minutes" *after* theft. It is protocol-level and after the fact, and the SDF post does not address app-level pauses. Firebreak acts *before* the borrow. Position it as the app-layer complement: "CAP-77 recovered most of the XLM; Firebreak is about not lending it out."

---

## 5. Real-user story (sourced only)

1. **Script3, which built and operates the Blend stack, paid for the missing lane.**
   - Repo `script3/yieldblox-incident-remediation` (created 2026-02-25) has per-asset loss files, with remediation logs dated 2026-02-27 for EURC, XLM and USDC and 2026-03-20 for BLND-USDC-LP.
   - Sums computed by us from `data/aggregate_loss_*.csv`:
     - USDC: 476 rows, total_loss 982,544.26
     - XLM: 127 rows, 59,619,554.86
     - EURC: 61 rows, 13,323.04
     - `backstop_remediation.csv`: 156 rows, tokens_due 1,469,074.24
   - Rows are per asset, so one account can appear in several files. Don't add the row counts up as "users".
2. **xBull froze its own vaults by hand on the same day.** `xBullCorp/yieldblox-incident-remediation` says "we froze both vaults…" on Feb 22. The vaults were $bUSDC and $bEURC. It says users were fully compensated, and that it "won't cover any future losses". This is a downstream integrator doing the job Firebreak automates.
3. **DeFindex strategies were among the lenders (strong inference, not confirmed by DeFindex).**
   - Three loss-row contracts (USDC `CCSRX5E4…URKJL`, EURC `CA33NXYN…3735A`, XLM `CBDOIGFO…GI5KP`) answer `asset()` and `get_keeper()`. That is the paltalabs Blend-strategy interface, and all three share keeper `GC7LSNNC…JGCP`.
   - Four more answer `name() = "BLEND VAULT"` and one `"AUTO COMPOUNDING VAULT"` (operators unidentified).
   - DeFindex is at $17.07M TVL (DefiLlama, 16 Dec). Per DeFindex's own case study (vendor-promotional), Beans integrated its vaults and users deposited $610K in three months.
4. **SDF asks for exactly this.** Quotes are verbatim from "Stellar DeFi security standards and best practices" (Justin Rice):
   - "A protocol that cannot pause a compromised contract is a protocol that watches its users lose funds in real time."
   - "For circuit breakers and emergency pauses: build them, test them, and know who can pull the lever."
   - "Every team member should know whom they call at 3 a.m. and what that person is empowered to do."
   - "the goal is minutes to detection, not hours, and the ability to trigger a pause on the strength of an alert."
   - "Timelocks on non-urgent privileged changes". Firebreak keeps the timelock and adds the urgent lane.
   - Emergency powers "should be narrowly defined and limited to what's needed to stop an incident".
   - For decentralized protocols, the post asks for "functionally equivalent controls" ("technical safeguards that don't need someone on call"; paraphrase of a list item, so check the exact wording in the README).
5. **The YieldBlox Security Council** existed. Bankless reports it sent the attacker an on-chain bounty message. The governor source shows a council can only cancel, so the council had a voice but no pause.

Not claimed: any adopter, LOI, forum reply or interest from Script3, xBull, PaltaLabs or the YieldBlox DAO.

---

## 6. Variant decision

**Recommended variant: "Firebreak v3, DeFindex-first adoption, Blend-proven".** It is the same product with three changes in emphasis:
1. The hero mechanism is the **permissionless, on-chain-verified trip** (anyone can pull it, the contract checks the evidence). The keeper quorum becomes the backup lane.
2. The **adoption path** leads with DeFindex vault Managers: one `set_emergency_manager` tx, $17.07M TVL, and strategy contracts that appear in the YieldBlox loss data. The Blend governor proposal is the second path.
3. A **live census** of real pools' emergency latency, which judges re-run, opens the demo, before the replay.

It scores higher than v2 because it removes the "trusted keepers" and "needs a 7-day vote first" objections without inventing anything. Not recommended: a pure DeFindex tool (drops the strongest proof, the Blend replay) and a backstop-q4w breaker for locked-admin pools (speculative; needs ≥30% of backstop shares; mentioned only as future work).

---

## 7. Scope delta (apply to firebreak-scope.md)

**Contracts**
- `firebreak-core`:
  - add `fn severity(status) -> u8` and `fn lane_allows(current, target) -> bool`
  - `LEVELS = {2, 4}`
- `firebreak-guardian`:
  - `emergency_freeze` level ∈ {2,4}
  - `NotEscalation` uses severity
  - new error `UnstableLevel` if 3 is requested
  - read back status after the set and assert it ∈ {2,4}
- `firebreak-registry`:
  - delete `attest` and the attestors
  - `attest_coverage(target)` calls `get_admin()` (BlendPool) or `get_emergency_manager()` (DefindexVault)
  - status `Covered | NotCovered | AdminLocked` (classic admin with master weight 0 and no signers is detected off-chain by the census and stored with an evidence hash, labelled)
- `firebreak-policy-oracle`:
  - `check` = `lastprice` vs the median of `prices(asset, N)` from the **same Pulse feed**, plus optional SEP-40 refs (RedStone) and a Chainlink adapter (`latest_round`)
  - staleness per source
  - `permissionless_trip` level fixed at 2
  - N, X and the min-history are governance params
  - the YieldBlox thresholds are picked on the Jan–Jun backfill only

**Tests (new)**
- update_status reverts level 3
- 3→2 allowed
- flash_loan blocked at 2
- `rescue` on an On_Ice pool succeeds, and fails cleanly at 100% utilization
- P27 via `set_auths`
- interface probes against recorded RPC fixtures
- the price-path re-enactment

**Services**
- `make census`
- Reflector event ingestion
- the CLAIMS.md checker inside `verify.sh`

**Docs**
- the risk page mirrors SDF's User-transparency list
- LIMITATIONS adds F6 (Reflector now includes AMM reserves) and the locked-admin pools

**Removed from claims** (kept as auxiliary): narrator, alert sinks beyond console/webhook, docs site.

**Video:** opens on the census table (0:00–0:20), then the replay, the arena (including an `update_status` attempt that fails to unfreeze), and the DeFindex one-tx adoption.

---

## 8. Prizes and bounties (brief.json)

- **Stacking:** brief.json says "**One prize per project**", from a $10k XLM pool (3000/2000/1250/1000/750 + 5×400). There are no sponsor bounties or side tracks to stack. Optimise for the top 3; ties go to Working product.
- **After the event (not a prize, not in brief):** SCF funds this category (Oracle Shield got $120K at SCF #43), and SDF names its Audit Bank in the standards post. These are routes, not claims.

## 9. Sources

- Blend v2 source: https://raw.githubusercontent.com/blend-capital/blend-contracts-v2/main/pool/src/contract.rs, `pool/src/pool/status.rs`, `pool/src/pool/pool.rs` (`require_action_allowed`), `pool/src/pool/submit.rs` (flash-loan gate)
- Blend mainnet IDs: https://raw.githubusercontent.com/blend-capital/blend-utils/main/mainnet.contracts.json
- Blend pool management docs: https://docs.blend.capital/tech-docs/core-contracts/lending-pool/pool-management
- DeFindex vault: https://raw.githubusercontent.com/paltalabs/defindex/main/apps/contracts/vault/src/lib.rs, `vault/src/access.rs`, `vault/src/strategies.rs`, `strategies/blend/src/lib.rs`
- soroban-governor: https://raw.githubusercontent.com/script3/soroban-governor/main/contracts/governor/src/contract.rs
- Reflector contract README (Pulse/Beam, interface): https://github.com/reflector-network/reflector-contract ; connector: https://github.com/reflector-network/reflector-stellar-connector (README, `src/pools/pool-guards.js`, commit history)
- Oracle providers: https://developers.stellar.org/docs/data/oracles/oracle-providers
- Delegated auth: https://developers.stellar.org/docs/build/smart-contracts/example-contracts/delegate-auth ; fork testing: https://developers.stellar.org/docs/build/guides/testing/fork-testing
- SDF standards: https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices ; CAP-77: https://stellar.org/blog/foundation-news/quorum-freeze-cap-77-governed-onchain-incident-response
- Script3 remediation: https://github.com/script3/yieldblox-incident-remediation ; xBull: https://github.com/xBullCorp/yieldblox-incident-remediation
- Bankless (Script3 statements, Security Council): https://www.bankless.com/read/news/lending-market-blend-suffers-10m-exploit
- Oracle Shield: https://communityfund.stellar.org/submissions/recQ4g4OKMNXnHQX4 , https://communityfund.stellar.org/project/stellar-oracle-shield-by-sun-zu-lab-vh0
- safe-oracle: https://docs.rs/crate/safe-oracle/0.3.0
- DefiLlama: https://api.llama.fi/tvl/blend-pools-v2 , /tvl/blend-backstop-v2 , /tvl/defindex (read 16 Dec 2026)
- DeFindex Beans case study (vendor): https://defindex-landing-bt1drrswg-paltalabs.vercel.app/blog/beans-case-study
- Live reads: mainnet RPC `https://mainnet.sorobanrpc.com` at ledger 66015084 (get_admin, get_config, settings, pool_data, reward_zone, Reflector version/lastprice, strategy asset/get_keeper); Horizon `/accounts/GAX2VVWVHU5YQY5J3NJBXKHI3FFKZN54BE6GRJCWSIKSBZTQWJJNJMPC`
- Gallery: gallery_all.json (parallax), waves/2-gallery/c23.json + c23raw/Cyberking99_tenor.md (tenor), c10raw/vincentofweb3_parallax.md

---

## 10. Review response (16 Dec 2026): design decisions, method limits, claims settled

### 10.1 Decision: how Firebreak holds emergency power

**DeFindex vaults (primary path): no admin takeover at all.** The vault has a separate EmergencyManager role. Firebreak takes only that role; the Manager keeps everything else. There is no passthrough. Its powers are `pause_strategy` and `rescue`. `unpause_strategy` is never exposed on the watcher lane.

**Blend v2 pools (secondary path): a closed, typed admin proxy.** Blend v2 has no separate emergency role (verified in `pool/src/contract.rs`), so the pool admin is the only lever. That makes the proxy a stated trade-off, not an accident. We keep its surface small and fixed:
- The pool has exactly **6 admin-only functions**: `propose_admin`, `update_pool`, `queue_set_reserve`, `cancel_set_reserve`, `set_status` and `set_emissions_config`. The guardian exposes one typed wrapper per function. Each wrapper requires `dao.require_auth()` and passes its arguments through unchanged.
- **There is no generic `exec`/`invoke` passthrough.** If Blend adds an admin function, it can't be reached through the guardian until the DAO swaps to a new guardian, and that swap is the DAO's own `propose_admin` call through the guardian.
- **Exit hatch:** `return_admin(to)` is DAO-only. It calls `pool.propose_admin(to)`, and the target accepts. The DAO can leave at any time, with no watcher veto.
- **The guardian is immutable:** it has no upgrade function, and its WASM hash is published and checked by `make census`.
- **The watcher lane** can call only `set_status(2)` (anyone, with on-chain evidence) or `set_status(4)` (keeper quorum). It never lowers severity.
- **Test:** an auth matrix where each of the 6 wrappers rejects a non-DAO caller, plus a property test that no reachable call path from a non-DAO caller changes anything except the status, and that only towards {2, 4}.
- **Residual risk (stated in LIMITATIONS):** a bug in the guardian is a bug in a pool admin. This is mitigated by the small, fixed surface, the tests and the exit hatch, but it is not removed. DeFindex is the lower-risk path for this reason.

### 10.2 Limits of the anyone-can-trip price check (by design; documented, not hidden)

| Gap | Why the method can't catch it | What limits the damage |
|---|---|---|
| **Slow manipulation** (the price drifts over many records) | The median of the last N records moves along with the price | Keeper-lane signals: borrow velocity and collateral jump. Also states the minimum detectable move per window for the chosen N and X |
| **Poisoned source** (the feed itself is corrupted from the start) | The check compares the feed only to its own history | An optional independent SEP-40 reference (RedStone). When no second source exists, the risk page labels the pool "single-source: permissionless trip blind to source compromise" |
| **Griefing during a real crash** (anyone freezes a pool while prices are genuinely falling) | A real crash looks like a deviation | Level 2 stops **only new borrows**. Withdraw, repay and liquidation auctions continue (auction creation isn't status-gated in `pool.rs`; only cancel, action 9, is). A permissionless trip **expires after T ledgers** unless the keeper quorum or the DAO confirms it. Plus a per-pool cooldown. The false-freeze rate is measured on the Horizon backfill and published |

The README states these three gaps in its first screen, and section 3's innovation claim only says the check is verifiable, never that it is complete.

### 10.3 Claims settled (verified 16 Dec 2026)

- **Fixed v2 pool admin is locked: CONFIRMED.**
  - `CAJJZSGM…YBXBD.get_admin()` returns `GAX2VVWVHU5YQY5J3NJBXKHI3FFKZN54BE6GRJCWSIKSBZTQWJJNJMPC` (mainnet RPC simulate).
  - Horizon: the only signer is the master key, at weight 0. All thresholds are 0.
  - With no signer of weight above 0, the account can't authorize anything. Stellar docs describe a master weight of 0 with no other signers as permanently locking the account.
  - Ship with a testnet reproduction in `make census` as executable proof.
- **YieldBlox v2 admin is the governor: CONFIRMED.** `CCCCIQSD…GYFS.get_admin()` returns the contract `CANSYFVM…A6FQ`.
- **A loss-row contract is a DeFindex strategy: CONFIRMED by an independent directory, not by DeFindex.**
  - `CCSRX5E4337QMCMC3KO3RDFYI57T5NZV5XB3W3TWE4USCASKGL5URKJL` is listed in stellar.expert's public-directory as **"Defindex - USDC/Yieldblox"**, domain defindex.io, tagged `unsafe`.
  - Live, `asset()` returns `CCW67TSZ…MI75` and `get_keeper()` returns `GC7LSNNC…JGCP`.
  - It is **not** listed in paltalabs/defindex `public/mainnet.contracts.json`, so cite stellar.expert, not DeFindex.
- **The EURC and XLM loss-row contracts (`CA33NXYN…`, `CBDOIGFO…`): UNCONFIRMED.** Their full IDs weren't carried into this file. Verify them against the stellar.expert directory before claiming them, or drop them.
