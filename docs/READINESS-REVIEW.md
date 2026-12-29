# Review of the 173 outstanding findings

**These findings are about code that is on the test network, 32 of them about the lock itself.** They come from five outside tools that looked for known kinds of mistakes on 28 December 2026. None is about the optional protections that were never deployed: those came into the repository after this scan and have left it again.

| Where the 173 are | Findings |
|---|---:|
| The earlier lock, `4da09276…`: 11 arithmetic, 8 unwraps and map reads, 6 missing events, 3 vector inputs, 2 contract imports, 1 lifetime of a record, 1 SDK version | 32 |
| The rule and its math, which the lock and the emergency stop share | 9 |
| The switch | 16 |
| The emergency stop: guardian 20, policy engine 19 | 39 |
| Test contracts: price feeds and a flash loan receiver | 28 |
| Two [experiments](../experiments/README.md) that never ran on a network | 22 |
| Scripts and studies, found by CodeQL | 20 |
| Packages of others: 4 Rust, 3 JavaScript | 7 |

We found no fault in the deployed contracts among them. That is our own reading, and nobody outside has confirmed it. The worst-price rule is not in this review: it is in the lock of 28 December 2026 (`3e0ff529…`, earlier lock, still running) and in the current lock, v3 (`5b65c0b3…`). What the tools say about it, line by line and with our answers, is in [OUTSIDE-CHECKS.md](OUTSIDE-CHECKS.md).

The baseline is [3c01757](https://github.com/Dakshhhhh-ops/firebreak/tree/3c017572a6e205e64e790db8328dcbbc7f8d475a). Its [scanner run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52271063366) matters. The older run linked in [the original register](OUTSIDE-CHECKS.md) lacks the depositors script finding. This is an internal review of that baseline. The changed sources still need fresh analysis and independent sign-off.

| Group | Unique | Evidence and decision |
|---|---:|---|
| Scout arithmetic | 28 | Retain all nine categories in the original critical table for independent review. Bounds for the list counters come from the feed window and reserve count. The token calculations depend on checked arithmetic or release overflow traps. The explicit checked accumulation for ceilings that this review added stood in an option of the lock that has left the repository. The lock itself never had it, and relies on the overflow traps of its release build. An overflow can still abort a loan. Review the conversion from shares as a separate availability risk. |
| Scout unwraps and map reads | 27 | Keep failures closed for missing initialized state, invalid pool results or arithmetic overflow. Require installation and storage restoration tests before handover. |
| Scout contract imports | 7 | Fourteen reports refer to seven identical pairs of locations. Require reproducible WASM and provenance checks on every dependency change. |
| Scout vector inputs, stored lists and dynamic storage | 19 | Retain the existing owner and feed bounds. Large input costs and the lifetime of per-borrower records need measurement before rollout. |
| Scout TTL | 2 | A refreshed temporary counter must outlive both buckets. Recheck the assumed ledger cadence on each target network. |
| Scout missing events | 37 | Keep as observability debt. An operator must compare actual contract state with the approved configuration. |
| Scout assertions, unused enums and SDK suggestions | 26 | Reviewed as fixture, experiment, interface and toolchain concerns. Revisit with upgrades. Do not remove required pool interface functions. |
| CodeQL records and HTTP flows | 14 | Six outbound paths and eight report writers. Inputs and destinations in the reviewed tooling are project fixtures or operator configuration. Keep private inputs out of these jobs and constrain CI credentials. No general exemption for arbitrary URLs. |
| CodeQL file races and temporary paths | 4 | Changed the two read-modify-write operations to take exclusive directory locks and replace complete records atomically. Moved the mutation workspace from a shared predictable temp path to the checkout's target directory. Use a trusted private checkout. On interruption inspect any .lock directory before manual recovery. |
| CodeQL URL comparison and hash | 2 | Compare URL origins exactly. The other finding concerns a public network identifier. Keep password handling out of that code. |
| Cargo advisories | 4 | Cross-checked the four explicit exceptions in .cargo/audit.toml against the register. Keep the pinned compiler and review the test dependency graph on upgrades. No new exclusions. |
| npm advisories | 3 | The baseline run reported two SDK axios findings and one web elliptic finding. Retain all three for upstream upgrade review. Do not enable new wallet paths or accept arbitrary endpoint overrides without rechecking the shipped bundle. |

The two raw artifacts matched the documented rule and file counts using `scripts/outside-checks.ts`. The cargo audit job passed with four documented exceptions. Scout logged advisory database parsing warnings, so its report alone cannot establish dependency coverage. Totals are 146 distinct Scout locations after deduplication, 20 CodeQL reports and seven dependency findings. No findings are marked independently resolved here.

## Repeat the review

Download the scout and codeql artifacts from the linked run. From the repository root in Bash, with the extracted directories under `target/review-52271063366`, run

```sh
node scripts/outside-checks.ts Scout target/review-52271063366/scout/*.json
node scripts/outside-checks.ts CodeQL target/review-52271063366/codeql/*.sarif
node --test scripts/update-json.test.ts
node scripts/mutants/run.ts --check
node scripts/outside-checks.ts read
```

The last command is a release gate. It must report drift until a fresh scanner run has covered the modified lock. Compare changed locations even when rule totals match. Update the original register and hashes only after reviewing that run. The mutation command checks that edits still apply. It does not execute the mutation suite.
