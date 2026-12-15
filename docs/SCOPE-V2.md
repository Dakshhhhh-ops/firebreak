# Firebreak v2: definitive build spec

**Event:** Stellar Hacks: Full Orbit (DoraHacks, SDF). https://dorahacks.io/hackathon/stellar-hacks-full-orbit
**Window:** 14 to 29 Dec 2026 (deadline 29 Dec 12:00 PST = 30 Dec 01:30 IST). Only work done in this window counts.
**Judging:** Working product 30, Innovation 25, Market fit 25, Code quality 20. Judges clone, build, run, and check contract IDs and tx hashes. A claim they cannot confirm counts as not done. Ties go to Working product.
**Pinned stack:** Protocol 30 (mainnet and testnet), Stellar CLI 30.0.1, soroban-sdk 30.0.0, @stellar/stellar-sdk 17.4.0, Node 22.12+. Testnet was reset on 16 Dec 2026, so every testnet ID is created after that date by script.

**What changed from v1, all red-team fixes applied:**
- The replay is now offline and fidelity-checked: every footprint tx in L61340352..408, including the L367 `set_price`, with the end state asserted against checkpoint 61340415.
- The guardian core is now a proxy admin. P27 is used only in the multisig/passkey variant.
- "Market-scoped" is replaced by "pool-scoped". The default level is On_Ice (status 2).
- The trip rule needs two signals.
- The false-freeze rate is measured from a 2026 Horizon backfill, not a 30-day live run.
- The pitch leads with a governance-latency finding.
- SDF is quoted exactly, and every loss figure carries its source.

---

## 0. One-paragraph pitch

On 22 Feb 2026 the YieldBlox Blend v2 pool was drained. The admin that could have paused it was a soroban-governor DAO. Its settings were vote_delay 34560, vote_period 51840 and timelock 34560 ledgers, so it needed roughly a week of governance delay before it could act. Its council can only cancel proposals. In practice no emergency lane existed: "No circuit breaker fired" (Rekt).

Firebreak is that lane. It is an open-source guardian contract that becomes the pool's admin, or a DeFindex vault's Emergency Manager, through one governance vote. After that:
- A k-of-n watcher quorum can put that one pool On_Ice within a ledger.
- Everything else, including thawing, stays with the DAO behind its timelock.

The pitch line is **"One 7-day vote buys a 1-ledger emergency lane."** We prove the claim with an offline, fidelity-checked replay of the real drain. It shows what the lane would have saved, ledger by ledger, and every number comes from test output.

---

## 1. Facts we stand on (only from the input files; cite exactly)

### 1.1 Incident 1: YieldBlox DAO pool, 22 Feb 2026

- **Pool and contracts:**
  - Pool `CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS`
  - Pool oracle (adapter) `CD74A3C54EKUVEGUC6WNTUPOTHB624WFKXN3IYTFJGX3EHXDXHCYMXXR`
  - Reflector `CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M`
  - Admin (governor) `CANSYFVMIP7JVYEZQ463Y2I2VLEVNLDJJ4QNZTDBGLOOGKURPTW4A6FQ`
  - Reflector updater `GC2M2UTZ57GSENZBTPMLPB6QSAL2USIPHMXSUCT2I3V24GYWF3EI6RFA`
  - Attacker source `GBO7VUL2...C2WXC` (resolve the full key from Horizon tx `b810ba4a…`)
- **Timeline.** Every row matches Horizon `https://horizon.stellar.org/transactions/<hash>`:

| Step | Ledger | UTC | Tx |
|---|---|---|---|
| Sell offer 1.2185 USTRY @107 USDC | 61339940 | 2026-02-21 23:38:51 | `09e1a9d1197c9bf0af4e87da328c4f2d5eb49b487630aa61991fb5c1c4637cdb` |
| Price-setting buy: 0.0501003 USTRY for 5.3475699 USDC (= 106.74/USTRY, attack cost about $5.35) | 61340263 | 00:10:21 | `60fe039e96e88402d175c8de68e80651874ab125880dd384a1636914ba95bef1` |
| Reflector `set_price` #1 (poisoned 00:15 window) | 61340315 | 00:15:22 | `56466ad66cd5c49a251b9f1c7c0cf6b1b2f62d121b58ff856e2b43673b22be51` |
| Reflector `set_price` #2 (poisoned 00:20 window, so the exploit becomes possible) | 61340367 | 00:20:27 | `a37492555ca2d6c9803718665dba28b2f72a4236277c8dfcb36bf508880d96b3` |
| Supply 1 (USTRY) | 61340381 | 00:21:51 | `b810ba4a8d7547bb024f17b58c32cc644533176206d0f8178d4ba0a545cb7597` |
| Borrow 1 (1,000,196.70 USDC) | 61340384 | 00:22:09 | `ae721cacee382bdecac8d2c47286ecd42cb4711f658bb2aec7cba60dc64a31ff` |
| Supply 2 | 61340405 | 00:24:10 | `81f304ae627ba294df0f9c0708a58a2fe770b39d65f8cd0efe1d7d6d6cc885a6` |
| Borrow 2 (61,249,278.31 XLM) | 61340408 | 00:24:27 | `3e81a3f7b6e17cc22d0a1f33e9dcf90e5664b125b9e61f108b8d2f082f2d4657` |

- **Checkpoints:**
  - 61340351 comes before the L367 update and after L315, since (61340351+1) % 64 == 0.
  - 61340415 comes after borrow 2 and before the next Reflector update at L418, since 61340416 / 64 = 958444.
- **Headroom, reported both ways:**
  - From the poisoned price: L315 to borrow 1 at L384 is **69 ledgers**.
  - From exploitability: L367 to L384 is **17 ledgers**.
  - Also: the thin print at L263 is 121 ledgers before borrow 1, and borrow 1 to borrow 2 is 24 ledgers.
- **Mechanism (Blockaid):** the wrapper compared each price only with the previous window. The attack passed because "the manipulated price persisted across two consecutive price feed updates". The DK27ss PoC shows that the 00:15 and 00:20 windows were poisoned and 00:10 was normal. The attacker also had an existing liability of about 14,000 USDC before TX1 (DK27ss).
- **Loss figures differ by source, so always cite which:**
  - Blockaid: about $10.2M
  - BlockSec: "exceeding $10 million" ($1M + about $9.85M)
  - Rekt: $10.97M
  - DK27ss: about $10.86M
- **Containment:** about 48M XLM (about $7.3M) was quarantined by Tier-1 validators after the drain (Blockaid). That was out-of-band.
- **Pool today** (read via mainnet RPC getLedgerEntries): status 3, oracle = adapter `CD74A3…MXXR`.

### 1.2 Incident 2: Comet BLND-USDC pool (backs Blend), late Aug 2026

- **What happened:** about $717K was lost to a same-asset USDC swap accounting bug. No oracle was involved.
- **What followed:** Blend's backstop was paused. Stellar TVL went from about $270M (22 Aug) to about $98M (27 Aug), and about $170M left the chain (edgeX/DailyCoin, CoinTurk, citing DefiLlama). The split between withdrawals and theft is those articles' own interpretation.
- **Unknown:** the exploit tx hashes and the contract ID are not known yet. See section 5.6 for the gated plan.

### 1.3 Levers (verified in upstream source by the red team)

- **Blend v2** (`blend-contracts-v2` pool/src/contract.rs and pool/src/pool/status.rs):
  - `set_status` does `admin.require_auth()`.
  - Statuses 2 (admin on-ice) and 3 (on-ice) need backstop q4w < 75%. Status 4 (admin frozen) "can always be set".
  - While status is 4, `update_status` panics, so only the admin can lift a freeze.
  - Status > 1 blocks borrow on **every reserve**. Status > 3 also blocks supply.
  - Withdraw and repay stay open under every status, because only actions 0, 2, 4 and 9 are gated.
  - Per-reserve changes go through `queue_set_reserve` with a SECONDS_PER_WEEK delay.
  - `update_pool` cannot change the oracle.
  - The admin moves via `propose_admin` / `accept_admin`, and a contract can accept.
- **DeFindex vault** (paltalabs/defindex apps/contracts/vault/src/lib.rs):
  - `rescue`, `pause_strategy` and `unpause_strategy` call `require_any_role(EmergencyManager | Manager)`.
  - `rescue` unwinds a strategy into the vault, so funds stay in the vault.
  - `set_emergency_manager` exists.
- **P27 delegated auth** (https://developers.stellar.org/docs/build/smart-contracts/example-contracts/delegate-auth):
  - `env.custom_account().get_delegated_signers()` and `delegate_auth(&addr)` can only be called inside `__check_auth`.
  - The returned signers are unsanitized and must be checked against a registry.
  - Client simulation support for delegated auth is "still under development".
- **soroban-governor** (script3): the council can only cancel non-council proposals. It has no emergency execute.
- **Fork testing** (https://developers.stellar.org/docs/build/guides/testing/fork-testing): `stellar snapshot create --address … --ledger <seq>` and `Env::from_ledger_snapshot_file`. The snapshot command streams the full history-archive bucket list.
- **Retention:**
  - SDF Horizon keeps 1 year, so the Feb 2026 data ages out around Feb 2027.
  - RPC keeps about 7 days.
  - `queryEvents` exists only on archive-node-beta RPCs ("Standard Stellar RPC nodes do not support this method").

### 1.4 SDF asks (exact wording, from "Stellar DeFi security standards and best practices", https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices)

- "build them, test them, and know who can pull the lever"
- "should be narrowly defined and limited to what's needed to stop an incident"
- "the goal is minutes to detection, not hours"
- "Trust no single price feed for liquidation decisions if you can avoid it."

From "Flying blind" (https://stellar.org/blog/developers/flying-blind-why-onchain-monitoring-is-your-instrument-panel), the best platforms "pair real-time detection ... with automated response" so that "visibility turns into action rather than just another alert". The README uses these strings verbatim. Anything else from these posts is paraphrased and marked as such.

---

## 2. Architecture

```mermaid
flowchart LR
  subgraph Chain["Stellar (mainnet read-only / testnet live)"]
    POOL[Blend v2 pool]:::ext
    VAULT[DeFindex vault]:::ext
    GOV[soroban-governor DAO]:::ext
    ORA[Reflector / RedStone / Chainlink / Pyth]:::ext
    SDEX[SDEX + Soroswap / Aquarius]:::ext
    G[firebreak-guardian\nproxy admin]
    GA[firebreak-guardian-account\nP27 custom account]
    REG[firebreak-registry]
    PO[firebreak-policy-oracle]
  end
  subgraph Off["Off-chain (docker compose)"]
    W1[watcher/keeper #1]
    W2[watcher/keeper #2]
    W3[watcher/keeper #3]
    API[api + SSE]
    MCP[firebreak MCP server]
    NAR[narrator\nGroq free / Ollama / template]
    AL[alerting\nTelegram / Discord / webhook / email]
    WEB[dashboard + replay lab + wizard]
    DOCS[docs site]
    RL[replay-lab crate\noffline fixtures + sha256]
  end
  GOV -- "governance_call via timelock" --> G
  G -- "admin: set_status / queue_set_reserve ..." --> POOL
  G -- "emergency manager: pause_strategy / rescue" --> VAULT
  GA -. "multisig/passkey admin variant" .-> POOL
  W1 & W2 & W3 -- "emergency_freeze vote (k-of-n)" --> G
  PO -- "permissionless_trip (verifiable deviation)" --> G
  REG -- "attest coverage" --> G
  ORA & SDEX & POOL --> W1 & W2 & W3
  W1 --> API --> WEB
  API --> MCP
  W1 --> AL
  W1 --> NAR --> API
  RL --> WEB
  classDef ext fill:#eee,stroke:#888
```

**Trust split:**
- Watchers can only make one pool's status worse (2, 3 or 4), within a rate limit and a max level that the DAO sets.
- The governor can do everything, but only through its own existing vote plus the guardian's timelock.
- No off-chain component ever holds a key that can move funds.

---

## 3. Repo layout

```
firebreak/
  README.md                 what/who/how to run, IDs + hashes table, finished vs simulated
  AGENTS.md                 one command, layout, conventions, how to run every test
  Makefile                  demo | replay | test | fuzz | verify | deploy-testnet | refetch | backfill | docs
  docker-compose.yml        watcher x3, api, web, mcp, docs, ollama (profile), mock-chain (profile)
  rust-toolchain.toml       pinned toolchain for reproducible WASM
  Cargo.toml                workspace
  contracts/
    firebreak-core/         shared types, policy, rate limit, timelock queue (no_std lib)
    firebreak-guardian/     proxy-admin guardian (core path)
    firebreak-guardian-account/  P27 custom-account variant
    firebreak-registry/
    firebreak-policy-oracle/
    fixtures/
      thin-market-oracle/   SEP-40 mock reproducing VWAP-of-last-trade
      mock-defindex-strategy/
      mock-sep40-reference/
  vendor/                   pinned upstream WASMs by commit + sha256 (Blend v2 pool/backstop/factory,
                            soroban-governor, DeFindex vault/factory); never modified, credited in README
  crates/
    firebreak-rs/           public crate: Signal trait, clients, policy types, XDR helpers
    watcher/                tokio service (ingest, prices, signals, rules, executor, alerting, store)
    replay-lab/             fixtures loader, tx re-executor, fidelity diff, report
    backfill/               2026 Horizon trades + Reflector set_price decoder -> false-freeze report
    stellar-firebreak/      CLI binary (Stellar CLI plugin naming)
  fixtures/
    yieldblox-2026-02/
      snap-61340351.json    filtered snapshot (footprint only)
      snap-61340415.json    filtered snapshot for fidelity check
      txs/<ledger>-<idx>-<hash>.{env,res,meta}.xdr
      manifest.json         tx list, ledger seq + close time per tx, footprint keys
      SHA256SUMS
    comet-2026-08/          only if section 5.6 gate passes; else synthetic/ (labelled)
    recorded-ledgers/       watcher test fixtures + mock-mode feed
  packages/
    sdk/                    @firebreak/sdk (TypeScript, stellar-sdk 17.4.0)
    api/                    Fastify API + SSE (Node 22)
    mcp/                    MCP server (stdio + HTTP)
    web/                    Vite + React + Stellar Wallets Kit
  docs/                     docs site (VitePress): every page in section 11
  proposals/
    yieldblox-governor-adopt-firebreak.json   ready soroban-governor Calldata
  scripts/
    deploy-testnet.sh  verify.sh  refetch.sh  publish-registry.sh  reproducible-build.sh
  deployments/testnet.json  mainnet-watchlist.json
  .github/workflows/ci.yml  release.yml
  SECURITY.md  THREAT_MODEL.md  LIMITATIONS.md  REPLAY.md  INTEGRATION.md  BACKFILL.md
```

---

## 4. Contracts (soroban-sdk 30.0.0)

All contracts follow these rules:
- No upgrade function. Any upgrade must come from a new deployment plus a governance hand-off.
- Every persistent entry has its TTL extended on write. Keepers also bump TTL.
- Every state change emits an event. Errors are a `#[contracterror]` enum.

### 4.1 `firebreak-core` (library)

```rust
pub enum TargetKind { BlendPool, DefindexVault }
pub struct TargetCfg {
    kind: TargetKind,
    default_level: u32,          // 2 (On_Ice) unless DAO sets otherwise
    max_level: u32,              // ∈ {2,3,4}; 4 only if DAO opts in
    cooldown_ledgers: u32,       // per-target rate limit
    vote_window_ledgers: u32,    // approvals must land within this window
    last_action_ledger: u32,
    epoch: u32,                  // bumps on each thaw; prevents stale approvals
}
pub struct Evidence {
    signals: u32,                // bitmask of signal classes (sec 6.2); must have >= 2 bits
    observed_price: i128, reference_price: i128,  // 0 if not price-class
    trigger_ledger: u32,
    evidence_hash: BytesN<32>,   // sha256 of off-chain evidence bundle (stored by API)
}
pub struct Call { target: Address, func: Symbol, args: Vec<Val> }
pub struct Queued { call: Call, eta_ledger: u32, expiry_ledger: u32, executed: bool }
pub struct Incident { id: u64, target: Address, level: u32, evidence: Evidence,
                      approvers: Vec<Address>, ledger: u32, timestamp: u64 }
```

`timestamp` uses the host's ledger timestamp. P30 millisecond timestamps are recorded only if the host exposes them; this is checked at build time and documented in LIMITATIONS.

### 4.2 `firebreak-guardian` (proxy admin, the core path)

This is for pools whose admin is a governor DAO, as with YieldBlox. The guardian is the Blend pool `admin` and/or the DeFindex `EmergencyManager`. It calls the pool with contract-invoker auth.

**Storage:**

| Key | Type | Kind |
|---|---|---|
| `Governor` | Address | instance |
| `Watchers` | Vec<Address> | instance |
| `Quorum` | u32 | instance |
| `Timelock` | u32 (ledgers) | instance |
| `WatchersRevoked` | bool | instance |
| `Target(Address)` | TargetCfg | persistent |
| `Vote(Address target, u32 epoch, u32 level)` | Map<Address, u32 ledger> | temporary (TTL = vote window) |
| `Proposal(u64)` | Queued | persistent |
| `NextProposal`, `NextIncident` | u64 | instance |
| `Incident(u64)` | Incident | persistent |

**Functions:**

```rust
fn __constructor(env, governor: Address, watchers: Vec<Address>, quorum: u32, timelock_ledgers: u32);

// emergency lane (watchers)
fn emergency_freeze(env, watcher: Address, target: Address, level: u32, evidence: Evidence) -> Result<FreezeOutcome, Error>;
    // watcher.require_auth(); watcher ∈ Watchers && !WatchersRevoked
    // level ∈ {2,3,4} && level <= cfg.max_level && level > current pool status (escalate only)
    // popcount(evidence.signals) >= 2  (two-signal rule is declared on-chain, verified off-chain)
    // cooldown respected; record vote; if votes(target,epoch,level) >= Quorum within window:
    //   BlendPool -> pool.set_status(level); read back status; emit `freeze`; store Incident
    // returns Voted{count} | Executed{incident_id} | AlreadyAtOrAbove
fn emergency_pause_strategy(env, watcher: Address, vault: Address, strategy: Address, evidence: Evidence) -> Result<FreezeOutcome, Error>;
fn emergency_rescue(env, watcher: Address, vault: Address, strategy: Address, evidence: Evidence) -> Result<FreezeOutcome, Error>;
    // same quorum path; calls DeFindex vault pause_strategy / rescue (args per pinned vault ABI)
fn permissionless_trip(env, target: Address, verdict_source: Address) -> Result<FreezeOutcome, Error>;
    // only if verdict_source == registered policy-oracle and its check() returns Deviation over two refs;
    // level fixed at 2

// governance lane (governor only, timelocked)
fn queue(env, call: Call) -> Result<u64, Error>;          // Governor.require_auth(); eta = now + Timelock
fn execute(env, id: u64) -> Result<Val, Error>;           // anyone; after eta, before expiry; invokes call
fn cancel(env, id: u64) -> Result<(), Error>;             // Governor.require_auth()
    // thaw = queue(Call{pool, set_status, [0|1]}); bumps target epoch on execute
    // self-calls via queue: set_watchers, set_quorum, set_timelock, set_target, remove_target,
    //   accept_pool_admin(pool), hand_off_admin(pool, new_admin)  (pool.propose_admin)
fn revoke_watchers(env) -> Result<(), Error>;             // Governor.require_auth(); immediate; only reduces power
fn accept_pool_admin(env, pool: Address) -> Result<(), Error>; // self-only (via execute) or in the adoption proposal
// views
fn get_policy(env) -> Policy;  fn get_target(env, t: Address) -> Option<TargetCfg>;
fn get_incident(env, id: u64) -> Option<Incident>;  fn get_incidents(env, from: u64, limit: u32) -> Vec<Incident>;
fn get_proposal(env, id: u64) -> Option<Queued>;    fn get_votes(env, t: Address, level: u32) -> Vec<Address>;
```

**Events:** `freeze_vote`, `freeze`, `strategy_pause`, `rescue`, `queued`, `executed`, `cancelled`, `watchers_revoked`, `target_set`.

**Errors:** NotWatcher, LevelNotAllowed, NotEscalation, NeedTwoSignals, Cooldown, NotGovernor, TooEarly, Expired, AlreadyExecuted, UnknownTarget, Q4wBlocksLevel (from read-back), WatchersRevoked.

**Notes:**
- If q4w ≥ 75%, statuses 2 and 3 cannot be set. The guardian returns `Q4wBlocksLevel`, and the watcher escalates to 4 only if `max_level == 4` and the escalation rule in section 6.3 holds.
- The DAO keeps every power. The watchers can never thaw, change reserves, move admin or touch funds.

### 4.3 `firebreak-guardian-account` (P27 variant)

This is for pools or vaults whose admin is a multisig or a passkey smart account (for example from Smart Account Kit, https://github.com/stellar/smart-account-kit). It is the same policy (firebreak-core), implemented as a custom account.

```rust
fn __constructor(env, dao_signers: Vec<Address>, dao_threshold: u32, watcher_keys: Vec<BytesN<32>>, quorum: u32, timelock: u32);
fn __check_auth(env, payload: Hash<32>, sigs: Vec<WatcherSig>, contexts: Vec<Context>) -> Result<(), Error>;
  // For each context:
  //  EMERGENCY scope: Contract(pool,"set_status",[lvl]) with lvl∈{2,3,4}≤max_level, or vault pause_strategy/rescue
  //    on a registered target -> require >= quorum valid ed25519 watcher sigs over payload + cooldown
  //  GOVERNANCE scope: only self-calls queue/cancel. For these: signers = get_delegated_signers();
  //    reject if empty; each must ∈ DaoSigners (sanitize); count >= dao_threshold; delegate_auth(&s) each
  //  anything else -> Error::ContextNotAllowed
fn queue / execute / cancel / revoke_watchers / views  // as 4.2; execute calls target as the account itself
```

The README explains why both paths exist. A governor is not a signer, so `delegate_auth` cannot serve it, and the proxy path is used. A multisig or passkey DAO is a signer, and P27 lets its existing signer contracts authorize governance scope with no new keys. This is tested by "passkey DAO thaws via delegate_auth" (section 9). If client simulation for delegated auth is still incomplete, the SDK builds auth entries by hand. That is documented.

### 4.4 `firebreak-registry`

**Storage:**
- `Entry(Address target)` → `{guardian, kind, policy_hash: BytesN<32>, metadata_uri: String, attested_ledger: u32, attested_by: Vec<Address>}`
- `Targets` → Vec<Address>
- `Attestors` → Vec<Address>

**Functions:**

```rust
fn __constructor(env, attestors: Vec<Address>, quorum: u32);
fn register(env, guardian: Address, target: Address, kind: TargetKind, policy_hash: BytesN<32>, metadata_uri: String) -> Result<(), Error>;
   // guardian.require_auth() (the guardian's governor queues this as a self-call)
fn attest(env, attestor: Address, target: Address, admin_seen: Address, ledger: u32) -> Result<(), Error>;
   // Blend v2 pool exposes no admin getter we rely on, so admin is read off-chain from instance storage
   // via getLedgerEntries and attested by quorum; status = Covered only if admin_seen == guardian
fn get(env, target: Address) -> Option<Entry>;  fn list(env, from: u32, limit: u32) -> Vec<Entry>;
fn risk_page(env, target: Address) -> RiskPage; // roles, what watchers can / cannot do, timelock, quorum
```

### 4.5 `firebreak-policy-oracle` (on-chain verifiable trigger)

**Storage:** `Band(Address asset)` → `{max_dev_bps: u32, min_refs: u32}`, `Refs(Address asset)` → `Vec<RefSource{kind: Sep40|Adapter, contract: Address}>`, `Admin` (= guardian, so changes are governance-timelocked).

**Functions:**

```rust
fn check(env, pool_oracle: Address, asset: Asset) -> Verdict;
   // reads lastprice from pool_oracle and every ref; Deviation{bps} only if >= min_refs (default 2)
   // independent refs agree and pool_oracle deviates > max_dev_bps; stale refs ignored
fn set_band / set_refs (admin only)
```

Reference adapters ship only for oracles whose Stellar interface is verified at build (SEP-40 Reflector-style first). RedStone, Chainlink and Pyth adapters are added after each interface is checked against https://developers.stellar.org/docs/data/oracles/oracle-providers. No interface is assumed.

### 4.6 Fixtures

- `thin-market-oracle`: a SEP-40 mock. `set_price` is written by the arena attacker script so that it mimics Reflector's VWAP of the last trade on a thin pair.
- `mock-sep40-reference`: a sane reference feed.
- `mock-defindex-strategy`: a strategy for the vault leg when no testnet DeFindex deployment is usable.
- **Vendored upstream:** Blend v2 pool, backstop and factory, soroban-governor, and DeFindex vault and factory. They are built from pinned commits and stored with sha256 hashes. They are credited and never claimed as our work.

---

## 5. Replay lab (offline, fidelity-checked)

### 5.1 Fixture generation (`make refetch`, slow, needed once; judges never need it)

1. Write a footprint seed list:
   - the pool, the adapter `CD74A3…`, Reflector `CALI2BYU…`, and the backstop (read from the pool config)
   - the USDC, XLM and USTRY SACs. Their IDs are derived deterministically from the asset and network passphrase and printed in the manifest.
   - the attacker account and the Reflector updater
2. `stellar snapshot create --ledger 61340351 --address <seed...> --output json` to `snap-61340351.json`, and the same at `61340415`.
3. For every ledger n in 61340352..61340408:
   - Fetch `horizon /ledgers/{n}/transactions` with `result_meta_xdr`.
   - Keep a tx if its meta touches any ledger key in the snapshot footprint. This includes the L367 `set_price`, all 4 attacker calls, and any unrelated user actions on the pool or the SACs' balances for footprint holders.
   - Save the envelope, result and meta XDR, plus the ledger sequence and close time.
4. Expand the footprint until it is closed. If a kept tx reads a key that is not in the snapshot, add that key and re-snapshot.
5. Write `manifest.json` and `SHA256SUMS`, and commit them.

### 5.2 Baseline run (`cargo test -p replay-lab yieldblox_baseline`)

- Load `Env::from_ledger_snapshot_file("snap-61340351.json")`.
- For each manifest tx in order:
  - Set the ledger sequence and timestamp to that tx's ledger.
  - Decode `InvokeHostFunction`.
  - Re-invoke under `mock_all_auths()`. The real signatures were already validated on chain, and README says so.
  - Assert the success or failure matches the recorded result.
- **Fidelity assert:** compare every footprint entry against `snap-61340415.json`. The comparison excludes only `last_modified_ledger_seq` and TTL fields. Any other diff fails the test and prints the key-level diff.

### 5.3 Guarded runs (`yieldblox_guarded_*`)

- **Counterfactual setup:** deploy `firebreak-guardian` into the Env and overwrite the pool's `Admin` instance entry with it. That reproduces "the governor adopted Firebreak beforehand". The test name and the report both say so.
- Inject the quorum `emergency_freeze(level=2)` at ledger T+1 for each tier. Then continue replaying the real txs.

| Tier | Signals | Fires at | Freeze lands | Headroom to borrow 1 | Expected (the test decides) |
|---|---|---|---|---|---|
| A+B (two-signal) | thin print L263 + oracle-vs-reference at L315 | L315 | L316 | 69 ledgers (from poison) | both borrows revert |
| B@367 (two-signal: oracle-vs-ref + consecutive-window persistence) | L367 | L367 | L368 | 17 ledgers (from exploitability) | both borrows revert |
| D floor (abnormal borrow + HF<1 at reference) | L384 | L384 | L385 | 0 (24 to borrow 2) | borrow 1 succeeds, borrow 2 reverts |

- Each run also asserts that withdraw and repay still succeed after the freeze, using a synthetic depositor withdraw injected in the run.
- If q4w ≥ 75% in the snapshot, level 2 fails. The test then records `Q4wBlocksLevel` and runs a level-4 variant, labelled as such.

### 5.4 Report (`target/replay/yieldblox-2026-02.json`, rendered in the UI)

For each run the report gives:
- every tx: ok or error code
- amounts drained in native units (USDC, XLM)
- the USD value, with its price source declared. The default is the Reflector XLM price inside the snapshot at that ledger. Published figures like BlockSec's $9.85M are shown next to it only as cited comparisons.
- saved = baseline − guarded
- both headroom numbers
- the fidelity status and the fixture sha256 values

The README quotes this file and nothing else.

### 5.5 Fallback (only if fidelity fails)

Host and protocol differences can break fidelity, because the Feb 2026 WASM is replayed on an SDK 30 host. If that happens:
- Ship the failing diff.
- Fall back to an off-chain health-factor recompute from tx meta, in the style of DK27ss. Label it everywhere as "recompute, not replay".
- Never present it as a replay.

### 5.6 Comet Aug 2026 (second case, gated)

- **Gate:**
  1. Read the Blend backstop config via getLedgerEntries to get the backstop token, which is the Comet BLND-USDC pool.
  2. Find the exploit txs through Horizon in late Aug 2026, which is within the 1-year retention.
  3. Find the checkpoints on either side.
  4. Run the same pipeline.
- **If the gate passes:** run the `amm_accounting` signal (reserves vs balances drift, share-price monotonicity) against the replay. Report the ledger where it fires and what a **scoped** response would have stopped, such as pausing the exposed DeFindex strategy or putting one pool On_Ice. We do not claim anything about the $170M exit, because that is behavioural and cannot be replayed.
- **If the gate fails:** ship `fixtures/comet-synthetic/` as a labelled synthetic same-asset-swap bug on a mock AMM. The README says "Comet tx data not located" and gives the date checked.

---

## 6. Detection

### 6.1 Data sources

| Source | Use | Access | Fallback |
|---|---|---|---|
| Stellar RPC mainnet (2 providers, e.g. https://mainnet.sorobanrpc.com + one more) | getLedgers, getEvents, getTransactions, getLedgerEntries, simulateTransaction | HTTP | second RPC; then recorded-ledgers |
| Archive RPC (queryEvents, beta) | deep event history for backfill | only where offered | Horizon ops + meta decode |
| Horizon (https://horizon.stellar.org) | trades, offers, ledger ops, tx meta | HTTP/SSE | recorded fixtures |
| History archive | replay snapshots (refetch only) | `stellar snapshot create` | committed fixtures |
| Reflector `CALI2BYU…` | pool oracle path + reference | contract read | snapshot values |
| RedStone, Chainlink, Pyth | references where the asset is listed | contract read after interface verified | coverage matrix shows "not listed" |
| SDEX 7-day TWAP, Soroswap / Aquarius spot | references for long-tail assets | Horizon / contract read | omitted from median, never invented |
| Issuer NAV | RWA reference where published | HTTP | omitted |
| parallax, stellar-guarded-feed outputs | optional references (credited) | contract read | omitted |
| Blend pool / backstop state | reserves, utilization, status, q4w | getLedgerEntries + events | recorded |
| DeFindex vaults | strategies, roles | contract read (FAQ: API key not self-service, so call contracts directly) | recorded |

The coverage matrix (which reference covers which collateral) is generated and published. If an asset has fewer than 2 independent references, the price-class signals for it are marked "single-source" on its risk page. That follows SDF's "Trust no single price feed".

### 6.2 Signal classes (each one a `firebreak-rs::Signal` plugin)

| Bit | Class | Fires when |
|---|---|---|
| A | thin_market_print | a trade or offer on a collateral pair with notional < $N moves the price > k%, or sits > 10x off the reference |
| B | oracle_vs_reference | the pool oracle price is outside the band around the median of ≥2 independent references; also flags persistence across 2 consecutive oracle windows |
| C | collateral_value_jump | pool-wide collateral USD changes > x% in a window with no matching inflow |
| D | abnormal_borrow | a borrow > y% of reserve liquidity, or HF < 1 at reference prices |
| E | utilization_reserve | a utilization spike or reserve drop per reserve |
| F | backstop_q4w | a q4w surge; also whether 2 and 3 are still settable (q4w < 75%) |
| G | admin_wasm_change | an executable or admin change on a watched contract (can consume airlock or fleetsafe events) |
| H | amm_accounting | AMM reserves vs balances drift; share price falls without fees or withdrawals |

### 6.3 Trip rule (two signals)

- **One class:** WATCH. Send an alert and a narration. No on-chain action.
- **Two distinct classes from different data sources within the lookback window:** each keeper votes `emergency_freeze(level = default_level = 2)`.
  - The lookback is configurable. YieldBlox needs ≥ 52 ledgers to link L263 to L315.
  - The default value is picked from the backfill (section 6.4), and it is published.
- **Level 4:** used only if the pool policy opts in with `max_level = 4` and one of these holds:
  - 3 or more classes fire, or
  - D fires on a borrow that has actually executed.
  It is also the fallback when q4w ≥ 75% blocks levels 2 and 3. Nothing is auto-set to 4 by default, because thawing from 4 needs a governance vote.
- **DeFindex leg:** if a pool that a vault's strategy is exposed to goes On_Ice or Frozen, vote `emergency_pause_strategy`. `emergency_rescue` is used only under pool policy.

### 6.4 False-freeze measurement (`make backfill`, published in BACKFILL.md and on screen)

- **Scope:** every collateral asset of every watched mainnet Blend pool, 1 Jan 2026 to the run date.
- **Inputs:**
  - Horizon trades (1-year retention)
  - Reflector prices from decoded `set_price` txs of the updater account, plus contract reads at checkpoints where needed
  - reference prices where history exists
- **Outputs, per pool-month:**
  - WATCH count
  - two-signal trip count
  - level-4 count
  - whether YieldBlox 22 Feb tripped (it must, and the ledger is reported)
  - a list of each trip with its ledger and signals, so judges can audit it
- **Rule:** no number appears in the README until this job prints it. Thresholds are tuned on Jan–Jun data, and counts are reported on Jul–Dec, with both splits shown.

---

## 7. Services

### 7.1 Watcher / keeper (`crates/watcher`, Rust, tokio)

**Modules:**
- `ingest`: ledger follower with a persisted cursor (SQLite), gap backfill, and 2-RPC failover.
- `horizon`: SSE streams for trades and offers on collateral pairs.
- `prices`: reference aggregator, median with staleness rules.
- `signals`: the section 6.2 plugins.
- `rules`: section 6.3 policy, loaded per pool from YAML or registry `policy_hash`.
- `executor`:
  - builds `emergency_freeze`
  - runs `simulateTransaction` before every send
  - applies a fee-bump with a max fee
  - submits to both RPCs
  - polls `getTransaction` with a timeout cap (60 attempts / 60 s, per the FAQ guidance)
  - reads the status back from pool state
  - is idempotent, because on-chain votes are keyed by (target, epoch, level)
- `shadow`: mainnet mode with no keys. It writes "would have acted" records.
- `alerting`: Telegram bot, Discord webhook, generic signed webhook (HMAC), email (SMTP). Every sink has a console/file mock.
- `store`: SQLite holding incidents, evidence bundles (hash matches the on-chain `evidence_hash`) and cursor.
- `metrics`: Prometheus `/metrics` with ledger lag, signal counts, vote latency and RPC errors.
- `heartbeat`: dead-man alert if a keeper misses N ledgers.

**Keeper redundancy:**
- 3 keepers in compose, each with its own watcher key (testnet) and its own RPC pair.
- The on-chain quorum (2 of 3) dedupes votes, so no leader election is needed.
- Deployment guidance covers separate hosts and providers, and states that a key never leaves its keeper.

### 7.2 API (`packages/api`, Fastify, Node 22)

**Routes:**
- `GET /pools`, `GET /pools/:id`, `/pools/:id/risk-page`
- `GET /incidents`, `/incidents/:id`
- `GET /replay/:case` (serves the report JSON)
- `GET /backfill`
- `GET /keepers`
- `GET /coverage`
- `POST /onboard/proposal` (builds governor calldata)
- `GET /stream` (SSE)

Keys live server-side only. Responses carry a `source` field (`live-mainnet | testnet | recorded | mock`).

### 7.3 Narrator (`packages/api/narrator`)

- Turns an incident trace into SDF's 48-hour preliminary-report shape (timeline, impact, actions, next steps).
- **Models:** free Groq tier or local Ollama only, with a template fallback that needs no model. Paid models are never used.
- **Context enrichment:** Raven MCP (https://raven.stellar.org, github stellar-experimental/stellar-raven) for chain and docs lookups, with Stellar Skills (https://skills.stellar.org) as agent instructions. If Raven is unreachable, narration uses only our own trace, and the output says which.
- Every narrated number is taken from the trace, never generated. A test checks that every number in the narration appears in the trace.

### 7.4 MCP server (`packages/mcp`)

**Tools:**
- `get_pool_status(pool)`
- `get_risk_page(pool)`
- `list_incidents(filter)`
- `get_incident(id)`
- `explain_incident(id)` (narrator)
- `run_replay(case, tier)` (local replay-lab)
- `get_backfill(pool)`
- `build_adoption_proposal(pool, governor, policy)`
- `simulate_policy(pool, policy, range)` (backfill engine)

It is read-only except for proposal building, and it never signs. It works next to Raven MCP. Docs cover Claude Code, Codex and generic MCP clients.

### 7.5 CLI (`stellar-firebreak`, Stellar CLI plugin naming; confirm against the CLI plugins docs)

- `init`: writes the policy YAML
- `protect --pool --governor|--multisig`: prints the proposal or tx
- `status <pool>`
- `incidents`
- `replay yieldblox [--tier]`
- `shadow --mainnet`
- `backfill <pool>`
- `verify`
- `keeper run`

Output is human-readable and also available with `--json`.

### 7.6 SDKs

- **`@firebreak/sdk` (TS):**
  - `protectPool()`, `buildAdoptionProposal()`
  - `getPolicy()`, `getIncidents()`, `getRiskPage()`
  - `verifyCoverage()`
  - `subscribe()` (SSE)
  - `buildDelegatedAuthEntries()` (the P27 hand-built path)
- **`firebreak-rs`:**
  - the `Signal` trait so protocol teams can add invariants
  - typed contract clients
  - an XDR footprint helper reused by the replay lab

---

## 8. Dashboard (`packages/web`, Vite + React + Stellar Wallets Kit)

Every panel carries a source badge (LIVE MAINNET / TESTNET / RECORDED / MOCK). Mock mode shows a full-width banner.

1. **Overview:** watched mainnet Blend pools and DeFindex vaults (read-only), with status, last oracle print vs reference median, active signals and ledger lag. The watchlist lives in `deployments/mainnet-watchlist.json`. It is discovered at build from the Blend factory and backstop and from DeFindex factory events, and it is never hand-typed.
2. **Pool page / public risk page:**
   - admin type (governor / multisig / Firebreak)
   - governance latency in ledgers (for governor admins, vote_delay + vote_period + timelock read from chain; YieldBlox's governor = 120,960 ledgers)
   - reference coverage, q4w, utilization
   - what a Firebreak watcher could and could not do here
3. **Incident timeline:** ledger-by-ledger events, signals, votes, the freeze tx, read-back, narration, and the evidence bundle with its hash.
4. **Replay Lab:**
   - pick a case and tier
   - ledger scrubber across L61340263..408, with links to the real Horizon txs
   - side-by-side balances, before and after, in native units and $
   - "drained / saved", with both headroom numbers
   - fidelity badge (PASS/FAIL with diff) and fixture sha256 values
   - a "run it yourself" command
5. **Backfill report:** trips per pool-month, the YieldBlox day highlighted, the train/test split, and a list of each trip.
6. **Testnet arena:** twin pools. A button runs the attacker script against both and shows the live tx hashes for drain vs freeze, plus a withdraw succeeding on the frozen pool.
7. **Governance:**
   - queued proposals, thaw queue and timelock countdown
   - watcher rotation and revoke
   - a P27 tab: a passkey DAO signs a thaw through delegate_auth
8. **Onboarding wizard:**
   - (a) detect the admin type
   - (b) choose a policy (levels, quorum, cooldown, references)
   - (c) dry-run the policy against the backfill ("would have tripped N times")
   - (d) output a governor proposal JSON, a multisig tx, or a DeFindex `set_emergency_manager` tx
   - (e) attest in the registry
9. **Keepers:** heartbeat, RPC health, vote latency, alert sink status.
10. **Alerts settings:** configure Telegram, Discord, webhook and email per pool. Test-send works in mock mode.

Accessibility: keyboard navigation, contrast-safe status colours paired with text labels, and no colour-only signals.

---

## 9. Tests

| Layer | What | Where |
|---|---|---|
| Unit (contracts) | every `emergency_freeze` branch (non-watcher, level outside {2,3,4}, > max_level, de-escalation, < 2 signals, cooldown, stale epoch, quorum not met, quorum met executes, revoked watchers); queue/execute/cancel timing (too early, expired, double execute, non-governor); thaw bumps epoch; `revoke_watchers` immediate | `contracts/*/src/test.rs` |
| Unit (P27 account) | emergency context allowed with quorum sigs; governance context with empty delegate list rejected; unregistered delegate rejected; below dao_threshold rejected; non-allowlisted context rejected; mixed contexts | `firebreak-guardian-account` |
| Integration (real Blend v2 WASM in Env) | guardian is admin via propose/accept; level 2 blocks borrow on every reserve; withdraw and repay still pass; level 4 blocks supply; only governance can thaw from 4; q4w ≥ 75% blocks 2/3 → `Q4wBlocksLevel` | `contracts/firebreak-guardian/tests/blend.rs` |
| Integration (DeFindex WASM) | guardian as EmergencyManager pauses a strategy; rescue keeps funds in the vault | `tests/defindex.rs` |
| Integration (soroban-governor WASM) | the adoption proposal JSON executes end to end; thaw via proposal → queue → execute | `tests/governor.rs` |
| Property (proptest) | random `Call`/`Context` sets never let the watcher lane reach a function or argument outside the allowlist; status only escalates; votes never double-count | `tests/prop.rs` |
| Fuzz (cargo-fuzz, per the SDF fuzzing guide in the Resources tab) | `emergency_freeze` and `__check_auth` inputs; invariants: no fund movement, no admin change, no status decrease from the watcher lane | `fuzz/` |
| Invariant (stateful) | random sequences of watcher and governor actions: governor power is never reduced except by itself; watcher actions are bounded by policy | `tests/invariants.rs` |
| Replay | baseline fidelity vs 61340415; 3 guarded tiers; withdraw-after-freeze; sha256 of fixtures checked first | `crates/replay-lab/tests` |
| Watcher | recorded-ledger fixtures (the YieldBlox window as a feed) trip at L315; RPC outage and failover; timeout cap; duplicate votes are idempotent; two-signal rule; narration numbers ⊆ trace | `crates/watcher/tests` |
| Backfill | decoder vs known `set_price` txs (L315, L367) | `crates/backfill/tests` |
| Testnet e2e (`make e2e`) | deploy, twin-pool attack, asserts unprotected success + protected failure, writes hashes to `deployments/testnet.json` | `scripts/` |
| Web / API | vitest + API contract tests; mock-mode snapshot tests | `packages/*` |

**CI (GitHub Actions):**
- fmt, clippy -D warnings, cargo test (all)
- replay tests (offline, fixtures committed)
- 60 s fuzz smoke per target
- reproducible WASM build with a hash diff against the release
- contract size and budget report
- node lint, typecheck and vitest, web build, docs build
- `verify.sh --offline`

The nightly job runs the full fuzz and `verify.sh --online` against testnet and Horizon.

**Reproducible builds:**
- `scripts/reproducible-build.sh` builds the WASMs in a pinned Docker image (Stellar CLI 30.0.1 + `rust-toolchain.toml`) and prints sha256 values.
- The release workflow publishes those hashes.
- `scripts/publish-registry.sh` publishes the guardian, guardian-account, registry and policy-oracle to Stellar Registry with source verification, following the Registry docs and the 2026-11-12 dev meeting. The exact command is confirmed at build, and the published names and versions go in the README.

---

## 10. Run, mock mode, verify

**One command:** `make demo` (equivalent to `docker compose up`). The default is `MODE=mock`, with no keys, no network and no model needed.

**Other targets:**
- `make demo MODE=testnet`: uses `deployments/testnet.json`. Keepers get funded via Friendbot.
- `make demo MODE=mainnet-shadow`: read-only mainnet monitoring, no keys.
- `make replay`: the offline YieldBlox replay. Prints the report and verifies sha256.
- `make test`, `make fuzz`, `make e2e`, `make backfill`, `make docs`, `make deploy-testnet`, `make refetch`
- `make verify` (`scripts/verify.sh`):
  - checks fixture sha256 values
  - reads every contract ID and tx hash in the README table from testnet RPC and checks it exists with the claimed result
  - checks the 7+1 mainnet hashes on Horizon when reachable, otherwise against the committed XDR, and prints the Horizon retention date

**Mock / fallback matrix (every external dependency):**

| Dependency | Mock / fallback | Visible label |
|---|---|---|
| Mainnet RPC | second RPC, then recorded ledgers | RECORDED |
| Testnet RPC / Friendbot | mock-chain profile (recorded testnet run) | MOCK |
| Horizon | recorded trades and offers | RECORDED |
| Archive RPC / queryEvents | Horizon + meta decode | note on backfill page |
| History archive | committed snapshots | none needed (default path) |
| Reflector / RedStone / Chainlink / Pyth | snapshot values; "not listed" in coverage | per-source badge |
| Soroswap / Aquarius / SDEX TWAP | omitted from median | coverage matrix |
| Groq / Ollama | template narrator | "template narration" |
| Raven MCP | trace-only narration | "no Raven context" |
| Telegram / Discord / SMTP / webhook | console + file sink | "mock sink" |
| Stellar Registry | local hash list | README states status |
| Wallet (Wallets Kit / Varial) | server-side testnet signer for arena only | "demo signer" |
| DeFindex testnet deployment | vault built from pinned source; else mock strategy | MOCK |

**AGENTS.md** covers:
- the one command
- the repo map
- how to run each test suite
- environment variables (all optional, with mock defaults)
- the rules: never hand-edit `deployments/*.json`, simulate before send, keys server-side only
- where to add a Signal plugin

---

## 11. Docs (README + docs site)

**README sections:**
- What it is, and the line "One 7-day vote buys a 1-ledger emergency lane"
- Who it is for
- How to run: `make demo`, then replay, then testnet
- Contract IDs + tx hashes table. It is generated by `deploy-testnet.sh` and has these columns: contract, ID, WASM sha256, Registry entry, and each demo tx with expected/actual result. Nothing in it is hand-typed.
- Replay results, quoted from the report JSON
- Backfill counts, quoted from the job
- **What is finished**
- **What is simulated / mocked**, and why
- **Not claimed:**
  - the Comet tx data (unless the gate passed)
  - current admins of pools we don't run
  - any USD figure not produced by our report
  - P30 ms timestamps (unless verified)
- Security notes, plus a link to THREAT_MODEL
- Prior work credited (section 13)
- Exact SDF quotes
- The Horizon retention note

**Docs site pages:**
- Concepts (levels, lanes, two-signal rule)
- Integrate: Blend governor pool, Blend multisig/passkey pool (P27), DeFindex vault
- Policy reference
- Signals reference + writing a Signal
- Replay methodology (REPLAY.md)
- Backfill methodology (BACKFILL.md)
- Keeper ops (redundancy, alerting, metrics)
- MCP / CLI / SDK reference
- Threat model
- Limitations
- FAQ

---

## 12. Security notes and threat model

**Assets:** depositor funds in guarded pools and vaults; pool availability (the Comet lesson is that a pause has a cost of its own); governance authority.

| Threat | Impact | Mitigation |
|---|---|---|
| Watcher key theft | grief: pool put On_Ice | k-of-n quorum, cooldown, max_level (default 2), escalate-only, governor `revoke_watchers` immediate; withdraw/repay stay open |
| Watcher collusion (≥ quorum) | repeated freezes | same bounds; epoch/thaw via governance; public incident log; keepers held by separate parties |
| Fake signals / single-source manipulation | false trip | two classes from different sources; ≥ 2 references; backfill-published rates |
| Reference oracle compromise | false or missed trip | median of independents; staleness rules; single-source flag on risk page |
| RPC lies or outage | missed or wrong action | 2 providers, simulate + read-back, recorded-ledger tests, heartbeat alert |
| Attacker races the freeze in the same ledger | partial loss | headroom metric reported honestly; tier D floor; tx ordering inside a ledger is not guaranteed |
| q4w ≥ 75% | levels 2/3 unavailable | explicit error; opt-in level-4 fallback |
| Governor capture | full control | out of scope (already all-powerful); Firebreak adds no new power to it |
| Stale approvals replayed | unintended freeze | votes keyed by epoch + level, temporary storage TTL = vote window |
| Guardian storage TTL expiry | guardian unusable | TTL extended on every write and by keepers; alert on low TTL |
| P27 unsanitized delegated signers | auth bypass | registry membership check + threshold; dedicated tests and fuzz |
| Fee spikes | freeze not included | fee-bump with configured max; two submit paths |
| Unaudited code | unknown bugs | stated plainly; testnet and own pools only; no mainnet guardian on others' pools |
| Over-pausing (bank run) | TVL exit | On_Ice default, pool-scoped, exits open, never auto-4 by default |

`SECURITY.md` covers the disclosure contact, the scope, and the fact that the code is unaudited.

---

## 13. Positioning and prior work (credited in README)

| Work | What it does | Relation to Firebreak |
|---|---|---|
| parallax (vincentofweb3/parallax) | median oracle guard; 11-step YieldBlox-style replay on testnet with demo tokens | Prevents at the feed, so a pool must be built on it; `update_pool` cannot change an existing pool's oracle. Firebreak responds at existing pools via admin hand-off and replays real state with a fidelity check. Can be a reference source. |
| stellar-guarded-feed (jf-cmyk) | fail-closed SEP-40 guard for Blend | Feed-side, needs a new pool; usable as a reference. |
| stellar-price-quorum (devodii) | oracle testkit + quorum router + MCP; suggested "Liquidation Fire Drill" | Dev-time; Firebreak acts at runtime with on-chain authority and ships the real-incident replay. |
| airlock (tolgastudent8-maker) | upgrade timelock + rehearsal; cites SDF standards | Different threat (upgrades); its events can feed signal G. |
| fleetsafe (Terrakin99) | canary gate + guardian rollback for fleet upgrades | Upgrade safety; complementary via signal G. |
| DK27ss/YieldBlox-10M-PoC (https://github.com/DK27ss/YieldBlox-10M-PoC) | decodes the attack and recomputes health factors from tx meta | Prior art for our decode; credited. Firebreak adds an executed counterfactual replay asserted against the 61340415 checkpoint. |
| xBullCorp/yieldblox-incident-remediation (https://github.com/xBullCorp/yieldblox-incident-remediation) | xBull froze its own vaults the same day | A real downstream-freeze precedent; it motivates the DeFindex leg. |
| Also nearby (gallery) | stellar-price-guard, soroban-exploit-radar, defindex-oracle-reader, depeg-guard, SoroReplay, Kyroos, CODEPIN, AegisQ | Feed guards, advisory pollers, user-side policy or generic replay. None is a quorum-gated, governance-scoped responder on real Blend/DeFindex levers. |
| Funded / vendors | Sun Zu Lab Oracle Shield (SCF #43, https://communityfund.stellar.org/project/stellar-oracle-shield-by-sun-zu-lab-vh0), Hypernative (https://stellar.org/blog/developers/monitoring-stellar-with-hypernative), Blockaid, Cyvers, Solarkraft | Monitoring and alerts. Any of them can sit behind Firebreak as a watcher. Firebreak is the open, auditable response contract. |

Gallery searches for circuit breaker, pause guardian, firebreak and exploit replay terms found 0 repos (red team, 9 searches).

---

## 14. Testnet deployment and demo transactions (`scripts/deploy-testnet.sh`)

The script runs after the 16 Dec reset and is idempotent. It writes `deployments/testnet.json` and the README table.

1. Fund via Friendbot:
   - the deployer
   - 3 keepers
   - the attacker
   - a depositor
   - 3 DAO signers
   - a passkey account (Smart Account Kit)
2. Deploy the tokens: test USDC, XLM SAC, and a thin-market "tUSTRY" with a thin SDEX pair.
3. Deploy the oracles: thin-market-oracle and the references.
4. Deploy Blend v2 factory + backstop from the vendored WASMs, then pools **P-open** and **P-guarded**.
5. Deploy soroban-governor and make it the admin of P-guarded. Run the **adoption proposal** (propose_admin → guardian accept) through the real vote/timelock with short testnet settings, and record the hashes.
6. Deploy a DeFindex vault + strategy from the vendored source, or the labelled mock. Set the guardian as Emergency Manager.
7. Deploy the P27 variant guarding a third pool **P-passkey**, with the passkey DAO as governance signer.
8. Deploy the registry and policy-oracle. Attest coverage.
9. **Demo txs, each recorded with its expected and actual result:**
   - Attacker poisons the thin pair and the oracle.
   - Keepers vote, and the freeze executes on P-guarded.
   - Attacker borrow on P-open succeeds.
   - Attacker borrow on P-guarded fails with a status error.
   - Depositor withdraw on P-guarded succeeds.
   - A watcher attempt at `set_status(0)` / `queue` is rejected.
   - Governor thaw goes queue → execute.
   - DeFindex `pause_strategy` executes.
   - Passkey DAO thaws P-passkey via delegate_auth.
   - `permissionless_trip` executes via the policy-oracle.

**Mainnet:** read-only shadow only. No guardian is deployed on pools we do not own.

---

## 15. Ready governor proposal ("one 7-day vote buys a 1-ledger emergency lane")

`proposals/yieldblox-governor-adopt-firebreak.json` is soroban-governor Calldata for:
1. `pool.propose_admin(guardian)`
2. `guardian.execute(accept_pool_admin(pool))`

It is packaged as described in the governor source. It also contains the policy (`default_level 2`, `max_level 2`, quorum 2-of-3, cooldown, references) and its `policy_hash`. A CLI command and the wizard generate the same file for any governor pool.

We do **not** submit it on mainnet. On testnet it is executed end to end (section 14, step 5).

The README states the governance latency it removes, read from chain: 34560 + 51840 + 34560 = 120,960 ledgers. For emergencies that drops to 1 ledger, and the DAO keeps everything else.

---

## 16. Judging-criterion mapping

| Criterion (pts) | Features that earn it | How a judge confirms |
|---|---|---|
| Working product (30) | `make demo` in mock mode with zero config; offline replay with fidelity PASS; testnet twin-pool tx hashes; governor adoption executed; P27 thaw; DeFindex pause; live mainnet shadow board; backfill report | clone → `make demo`, `make replay`, `make verify`; click the hashes |
| Innovation (25) | governance-latency finding; quorum-gated, escalate-only, status-only emergency lane under a timelocked governor; executed counterfactual replay of a real exploit checked against chain state; two-signal rule with published false-trip counts; P27 used where it is genuinely required; permissionless on-chain trip | read the contracts, REPLAY.md and BACKFILL.md; run the tiers |
| Market fit (25) | named users (Blend pool DAOs and curators, DeFindex emergency managers, depositors via risk pages, wallets via badges); two real 2026 incidents; SDF standards quoted; no migration; ready proposal file; onboarding wizard; MCP for agents and protocol teams; vendors can plug in as watchers | risk page for real pools; proposal JSON; wizard dry-run against backfill |
| Code quality (20) | unit / property / fuzz / invariant / integration / replay / e2e tests; CI; reproducible builds; Registry publication; simulate-before-send; timeouts; server-side keys; threat model; honest limitations | CI badge, `make test`, `make fuzz`, hashes match release |

---

## 17. Demo video storyboard (3:00)

| Time | Picture | Narration beat |
|---|---|---|
| 0:00–0:15 | Horizon timeline of 22 Feb 2026, the 0.05 USTRY trade (about $5.35) | "Five dollars moved a price 100x. Then the pool lost over $10M (Blockaid)." |
| 0:15–0:35 | Governor settings read live: 120,960 ledgers | "The only admin that could pause needed about a week. No circuit breaker fired." |
| 0:35–1:05 | `make replay`: baseline fidelity PASS vs 61340415, then the three tiers; before/after balances | both headroom numbers, 69 and 17; figures read off the report |
| 1:05–1:40 | Testnet arena: twin pools, drain vs freeze, a withdraw still succeeds | tx hashes on screen |
| 1:40–2:05 | Scope: a watcher tries a thaw and is rejected; the governor thaws via the timelock; a passkey DAO thaws via P27 | "Watchers can only make one pool safer. The DAO keeps everything else." |
| 2:05–2:25 | Backfill report: trips per pool-month, YieldBlox day tripped | published counts |
| 2:25–2:45 | Mainnet shadow board, risk page, onboarding wizard → proposal JSON, MCP query from an agent | "One 7-day vote buys a 1-ledger emergency lane." |
| 2:45–3:00 | `make demo`, repo, IDs table | close |

---

## 18. Risk register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Historical snapshot fetch fails or is too slow | med | high | test first; committed fixtures mean judges never fetch; fallback recompute labelled |
| Replay fidelity fails (host/protocol differences, missing footprint tx) | med | high | footprint closure from meta; key-level diff output; labelled recompute fallback |
| q4w ≥ 75% at the replay ledger blocks level 2 | low/med | med | detect from snapshot; level-4 variant labelled |
| Vendored Blend / governor / DeFindex WASMs fail to deploy on P30 testnet | med | high | build from pinned source; mock fallbacks labelled; document |
| Delegated-auth client simulation incomplete | med | med | hand-built auth entries in the SDK; test via Env first |
| No verified Stellar interface for RedStone, Chainlink or Pyth | med | med | ship only verified adapters; coverage matrix shows the gaps |
| Long-tail collateral has < 2 references | high | med | single-source flag; price-class signal cannot be one of the two classes alone |
| Backfill shows a high false-trip rate | med | high | tune on Jan–Jun, report Jul–Dec; publish anyway; On_Ice default |
| Comet data not locatable | high | low | gated; labelled synthetic case |
| Horizon retention expires (~Feb 2027) | certain later | low | committed XDR + sha256; verify.sh offline mode |
| Testnet reset / Friendbot downtime | low | med | idempotent deploy script; mock-chain profile |
| Groq / Ollama unavailable | med | low | template narrator |
| Judges see "yet another oracle guard" | med | high | lead with governance latency + fidelity replay; credit and consume feed guards |
| Window rule (only 14–29 Dec work) | low | high | new repo, all commits in window, upstream vendored and credited, never presented as ours |
| Security-critical unaudited code | certain | high | stated; testnet and own pools only; threat model; fuzz |

---

## 19. Submission checklist

- [ ] Public repo created in the window; every commit dated 14–29 Dec 2026
- [ ] README: what / who / how to run, "How to run" section, one command, IDs + hashes table generated by script
- [ ] AGENTS.md
- [ ] `make demo` works on a clean machine in mock mode (CI job proves it)
- [ ] `make replay` offline: fidelity PASS (or labelled recompute) + 3 tiers + both headroom numbers
- [ ] `make verify` green offline and online
- [ ] Testnet: all section 14 txs recorded with expected = actual
- [ ] Governor adoption proposal executed on testnet; JSON committed
- [ ] P27 passkey thaw tx; DeFindex pause tx; permissionless_trip tx
- [ ] Backfill report published with counts; YieldBlox day tripped
- [ ] Mainnet shadow board live and labelled read-only
- [ ] Alerting demo (mock sinks + one real sink if configured)
- [ ] MCP server, CLI, TS SDK and Rust crate each with a quickstart
- [ ] Tests: unit, property, fuzz, invariant, integration, replay, e2e in CI; badge
- [ ] Reproducible build hashes; Stellar Registry entries listed
- [ ] THREAT_MODEL, SECURITY, LIMITATIONS, REPLAY, BACKFILL, INTEGRATION
- [ ] "Finished / Simulated / Not claimed" sections
- [ ] Exact SDF quotes; every loss figure cited to its source
- [ ] Prior work credited (section 13)
- [ ] Docs site built
- [ ] Video (optional) per section 17, ≤ 3:00
- [ ] DoraHacks form: repo, demo link, video, contract IDs, short description
- [ ] No hard-coded on-chain values shown as live (MeritPay critique)

---

## 20. Sources (only from input files or opened by the research/red-team waves)

- https://blocksec.com/blog/yieldblox-dao-incident-on-stellar-oracle-misconfiguration-enabled-a-10m-drain
- https://blockaid.io/blog/73-quarantined-how-blockaid-and-stellar-validators-contained-a-10m-price-manipulation-attack
- https://rekt.news/yieldblox-rekt
- https://quillaudits.com/blog/hack-analysis/yeildblox-10m-hack-explained
- https://horizon.stellar.org/transactions/<hash> (the 8 hashes in section 1.1) and `/transactions/60fe039e…/effects`, `/transactions/a37492555…/operations`, `/accounts/GC2M2UTZ…/transactions`
- https://mainnet.sorobanrpc.com (getLedgerEntries reads of pool and governor)
- https://pro.edgex.exchange/en-US/news/article/stellar-tvl-falls-after-blend-exploit
- https://en.coin-turk.com/stellar-defi-tvl-plunges-60yuzde-after-717k-blend-exploit-xlm-holds-0-18/
- https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices
- https://stellar.org/blog/developers/flying-blind-why-onchain-monitoring-is-your-instrument-panel
- https://stellar.org/blog/developers/monitoring-stellar-with-hypernative
- https://communityfund.stellar.org/project/stellar-oracle-shield-by-sun-zu-lab-vh0
- https://docs.blend.capital/tech-docs/core-contracts/lending-pool/pool-management
- https://raw.githubusercontent.com/blend-capital/blend-contracts-v2/main/pool/src/contract.rs
- https://raw.githubusercontent.com/paltalabs/defindex/main/apps/contracts/vault/src/lib.rs
- https://developers.stellar.org/docs/build/smart-contracts/example-contracts/delegate-auth
- https://developers.stellar.org/docs/build/guides/testing/fork-testing
- https://developers.stellar.org/docs/data/oracles/oracle-providers
- https://github.com/stellar/smart-account-kit
- https://raven.stellar.org, https://skills.stellar.org
- https://github.com/DK27ss/YieldBlox-10M-PoC
- https://github.com/xBullCorp/yieldblox-incident-remediation
- https://github.com/briwylde08/stellar-hackathon-faq
- https://github.com/MeritPay/MeritPay-Frontend/issues/27
- https://dorahacks.io/hackathon/stellar-hacks-full-orbit
- Gallery repos named in section 13 (github.com/<owner>/<repo> as listed)
