# Judge guide

<!-- read:start (scripts/proof-table.ts) -->
**What to read, 6 of the repo's 1229 files:**

1. [README.md](README.md): what it is, how to run it, where it loses
2. [CLAIMS.md](CLAIMS.md): each claim with the link or command that proves it
3. [contracts/firebreak-door/src/lib.rs](contracts/firebreak-door/src/lib.rs): the lock
4. [contracts/owner-delay/src/lib.rs](contracts/owner-delay/src/lib.rs): the contract that makes the owner's changes wait
5. [eval/mainnet-replay/replay.ts](eval/mainnet-replay/replay.ts): the replay on real mainnet prices, read-only
6. [docs/ADOPT.md](docs/ADOPT.md): what a pool's owner does and pays, and what breaks for each caller

The rest: the website (279 files), the evidence (270 files in eval/, and 1511 saved copies of test-network transactions in deployments/evidence/), the other contracts and tools, and 50 GitHub workflows that check it again.
<!-- read:end -->

## Check each claim

| Claim | Command or transaction | Expected |
|---|---|---|
| The pool without the lock pays a false price | [paid](https://stellar.expert/explorer/testnet/tx/7139586def1cd33dc9b9e6991872ff6e423422fae18d3cbbf07139ba12bc6841) | Paid |
| Lock v3 refuses the same request, same second | [refused](https://stellar.expert/explorer/testnet/tx/9fe30926188dca037cbe87bdf2382873708066a37224ad992839eb2ce94ed14e) | Refused, nothing moves |
| Refused on Reflector's real test-network feed too | [refused](https://stellar.expert/explorer/testnet/tx/319e4f112d3af6e9f0b81e09f67cc1eb2b2fba0e6adca2816487f9bb7e166a90) | `Abnormal`, lends nothing |
| The lock's Rust tests pass, both builds | `cargo test --locked -p firebreak-door` (add `--no-default-features` for the earlier lock) | All pass |
| Lock v3's code on a copy of mainnet state, read-only | [mainnet-copy on main](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52942215291) | Honest requests pass, false prices `refused: Abnormal` / `refused: NotCovered` |
| That copy behaves like mainnet | `cargo test -p firebreak-replay-lab --test mainnet_fidelity` | It replays 58 of 58 real mainnet requests with mainnet's results |
| February's attack, on real mainnet data, read-only | `node eval/mainnet-replay/replay.ts` (same rule in TypeScript, about a minute) | All three loans refused; an honest price at 11 of 88,958 rounds (0.012%) |
| No false alarm on live prices, rule public first | `node scripts/forward-score.ts` | 49 hours on live prices: 1,176 of 1,176 rounds, 6,468 prices judged, 0 alarms |
| Real loans, on real mainnet data, read-only | `node eval/real-loans/recompute.ts` | 912 real loans: the price check passed 874. The other 38 it could not judge |
| Every claim's transaction exists and ended as we say | `node scripts/verify-claims.ts` | `N/N PASS` |
| Every number on these pages has a source | `node scripts/proof-table.ts --check` | No error |
| The deployed file is this code | `gh attestation verify deployments/wasm/firebreak_door_v3.wasm --repo Dakshhhhh-ops/firebreak` | Built from commit `7f3cb44` |

Where it loses: [Limits](README.md#limits) and the [hard questions](docs/JUDGE-MORE.md#hard-questions). Everything else that was here: [docs/JUDGE-MORE.md](docs/JUDGE-MORE.md#from-the-judge-guide).

- **Since the film:** the film shows the earlier lock; lock v3 has the same loan rule. The multisig owner and the owner delay came after it.

**Words used here, in plain terms**

- **Pool:** a Blend lending market: people deposit tokens, others borrow against collateral.
- **Pool admin:** the one account that may change a pool's settings. The lock takes this role.
- **`min_collateral`:** a Blend setting; the lock sets it so high that Blend refuses every loan that does not come through the lock.
- **Lock:** our contract in front of the pool's loans; it lends only when the prices pass its check.
- **Owner-delay:** a contract that owns the lock and makes every change wait, except a freeze.
- **Keeper:** a scheduled job that keeps our test price sources' prices recent.
- **Testnet:** Stellar's test network; its money is pretend.
- **Reflector, RedStone:** price sources on Stellar run by other people; Reflector feeds Blend's pools, RedStone is a second source.
- **Kani:** a tool that proves a piece of code right for every input, not just tested ones.
- **Mutants:** copies of our code with planted bugs; the tests must catch each one.

<!-- top:start (scripts/proof-table.ts) -->
Every price source lied to two equal test pools in the same second. The pool that only compares its two sources [paid](https://stellar.expert/explorer/testnet/tx/7139586def1cd33dc9b9e6991872ff6e423422fae18d3cbbf07139ba12bc6841); the pool with lock v3, the current version, [refused](https://stellar.expert/explorer/testnet/tx/9fe30926188dca037cbe87bdf2382873708066a37224ad992839eb2ce94ed14e). The lock refuses in one of two ways. A loan not covered at the worst recent price fails, and nothing moves (error #8, as here). A price that jumped, is too old or has no second source that agrees is refused inside a transaction that succeeds, answers `Refused` (`Abnormal`) and lends nothing.
<!-- top:end -->
