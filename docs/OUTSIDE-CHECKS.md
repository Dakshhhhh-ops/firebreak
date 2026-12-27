# What tools made by others say about our code

Until 27 December 2026 we had written every check of this code ourselves. Now five tools written by other people look at it too, on GitHub's machines, every Monday. [All runs, with the raw results](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/outside-checks.yml). A run fails when a tool finds something that has no answer on this page.

**A tool is no audit.** It looks for kinds of mistakes that are known already. It can't tell whether our rule is a good rule, or whether the plan behind it holds. Nobody outside has audited Firebreak.

| Tool | What it looked at | Findings | Fixed | Stay |
|---|---|---|---|---|
| [Scout](https://github.com/CoinFabrik/scout-audit) 0.3.19, made for Stellar contracts | All eight of our contract packages | 130 | 0 | 130 |
| [cargo audit](https://rustsec.org) 0.23.0, a public list of holes in Rust packages | The packages our Rust programs and tests are built from | 5 | 1 | 4 |
| [cargo deny](https://github.com/EmbarkStudios/cargo-deny) 0.22.3, licences and origin | The same packages | 0 | 0 | 0 |
| [npm audit](https://docs.npmjs.com/cli/commands/npm-audit), a public list of holes in JavaScript packages | What our library, the pool census and the website install | 10 | 9 | 1 |
| [CodeQL](https://codeql.github.com) 2.27.7, by GitHub | TypeScript, JavaScript, Python, Rust and the GitHub workflows | 13 | 3 | 10 |

We found no fault in the contracts on the test network among these. We read every finding against the code to say so. Five times a tool was right about something real:

- The bot's journal used a version of SQLite with a known hole. **Fixed.**
- The website and two other packages installed code with known holes. None of it was in the site that visitors load. **Fixed, but for one that nobody has fixed yet.**
- Our test runs took one helper in whatever version its author had published last. **Fixed.** Every helper is now fixed to one exact version.
- A pool with a strange name could break a table in our census report. **Fixed.**
- The price door tells nobody when its owner changes a ceiling. **Stays**, see `storage_change_events` below.

## Fixed

| Finding | What it was | What we did |
|---|---|---|
| [RUSTSEC-2026-0459](https://rustsec.org/advisories/RUSTSEC-2026-0459), cargo audit | SQLite 3.53 and older can hand out leftover memory when it opens a pair of files that somebody has prepared. The bot keeps its journal in SQLite | New version, `rusqlite` 0.41 |
| [6746](https://github.com/advisories/GHSA-6746-99mh-37fc), [26pv](https://github.com/advisories/GHSA-26pv-57r2-4g6r), [rfgr](https://github.com/advisories/GHSA-rfgr-cjwv-66j6), [mc5p](https://github.com/advisories/GHSA-mc5p-3gj7-h877), [w5hq](https://github.com/advisories/GHSA-w5hq-g745-h8pq), [528h](https://github.com/advisories/GHSA-528h-pc64-c93x), [hqr4](https://github.com/advisories/GHSA-hqr4-qq8f-hg3x), [mjw6](https://github.com/advisories/GHSA-mjw6-4jj6-33hc), [mrhx](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5), npm audit | `axios`, `semver`, `es-toolkit`, `uuid`, `stream-json` and `zod`. They come with Stellar's library and with the wallet kit, for wallets that our site doesn't offer | New versions. The built site is the same as before, byte for byte, so none of them was in it |
| `actions/unpinned-tag`, 2 times, CodeQL | A helper in our test runs was named by a version that its author can move | All helpers in all workflows are named by the hash of their code |
| `js/incomplete-sanitization`, CodeQL | A pool name with a backslash and a bar could break out of its cell in the census report | Both are escaped, with a test |

## Scout: findings that stay

`policy` stands for `contracts/firebreak-policy/src/lib.rs`, `policy/evidence.rs` for the file next to it, and so on. `guardian`, `policy`, `door` and `core` do the work. `thin-market-oracle` is our test price feed and `flash-receiver` the attacker's helper in our tests. `native` and `review` are experiments that run nowhere.

| Rule, and how bad Scout calls it | Where, and how many | Our answer |
|---|---|---|
| `integer_overflow_or_underflow`, critical | `core/decide.rs` 2, `core/math.rs` 6, `door` 12, `guardian` 1, `policy` 2, `policy/evidence.rs` 5, `thin-market-oracle` 1 | A sum could get too big for its place in memory. Our builds check every sum (`overflow-checks` in `Cargo.toml`), so such a call stops and is undone. It never goes on with a wrong number. Could a stranger use that to block the stop? We went through all 29 and found no way: the lists have fixed sizes, and the counters would need four billion stops |
| `unsafe_unwrap`, medium | `door` 6, `guardian` 2, `native` 1, `policy` 2, `review` 4, `thin-market-oracle` 6 | The call stops if a value is missing. 16 of the 21 read what the contract stored when it was created, so it is there. The other 5 stop the call on purpose |
| `contract_import_dependency`, medium | `door` 4, `guardian` 4, `policy` 2 | We build against files of other contracts. That is the point: they are the exact files that run on the network, with [their hashes and origin](../vendor/README.md). Scout counts each of the 5 places twice |
| `avoid_vec_map_input`, medium | `door` 3, `guardian` 1, `thin-market-oracle` 2 | A list comes in unchecked. The door reads every entry before it opens, so a wrong one stops the call, and Blend checks the same list again. The others need the signature of the owners or of the test feed's admin |
| `dos_unexpected_revert_with_storage`, medium | `policy` 1, `thin-market-oracle` 3 | Anybody could make a stored list grow. Not here: only the owners can add to it, and it ends at 8. The test feed keeps at most 64 prices for each asset its admin added |
| `dynamic_storage`, medium | `thin-market-oracle` 4 | The same lists in the test feed |
| `unsafe_map_get`, medium | `door` 2, `policy/evidence.rs` 1, `review` 1 | Reading a table could stop the call. In the door it reads Blend's answer, and if that is broken nobody should borrow. In the policy it takes any value, so it can't stop |
| `ineffective_extend_ttl`, medium | `door` 1, `native` 1 | An entry is kept alive on every use, so it never runs out by itself. Nothing relies on that: both store the time and look at it |
| `storage_change_events`, suggestion | `door` 6, `guardian` 13, `native` 1, `policy` 6, `review` 1, `thin-market-oracle` 4 | Leave a public note, an event, when something stored changes. **Right for the door.** Blend records it when the door [takes over a pool](https://stellar.expert/explorer/testnet/tx/9eb629e6376130468dc17b0799764ef2cb688a883422f1ca7209aff72fe9fd37). But [a new ceiling](https://stellar.expert/explorer/testnet/tx/fd657fb93ba02457749240c20289e5b058a1b9da5d51f3d2a1dc1ec3b1661f46) leaves no event, so whoever watches has to ask the door for its rule. That belongs in the next version, because a contract on the network can't be changed. For the policy and the guardian it is a false alarm: Scout knows only the older way to write events. One of the 19, `policy_release`, writes none, but the policy writes one in the same call |
| `assert_violation`, suggestion | `native` 5, `review` 6 | The call stops without an error number. True, and harmless in an experiment |
| `soroban_version`, suggestion | `core` 1, `door` 1, `flash-receiver` 1, `guardian` 1, `native` 1, `policy` 1, `review` 1, `thin-market-oracle` 1 | Use Stellar's newest toolkit, 30.1.0. We do (`Cargo.lock`). Scout reads the oldest version we allow |

What Scout can't tell us: one of its 39 rules did not work. `known_vulnerabilities` could not read its own list, and cargo audit reads the same one. Since 24 December 2026 this version of Scout no longer builds as published, so our run adds one word (`--locked`) to its build script. Our own code and toolkit are the same as in our builds.

## cargo audit: findings that stay

None of these four packages is in the contracts. The list for the tool is [.cargo/audit.toml](../.cargo/audit.toml).

| Id | Package | Our answer |
|---|---|---|
| [RUSTSEC-2026-0620](https://rustsec.org/advisories/RUSTSEC-2026-0620) | `curve25519-dalek` 4.1.3 | It signs for the bot. The mistake needs an experimental compiler, and ours is fixed to a stable one. A corrected 4.1.4 came out on 26 December. We will take it when it has been out for longer than a day |
| [RUSTSEC-2026-0387](https://rustsec.org/advisories/RUSTSEC-2026-0387) | `crypto-bigint` 0.5.5 | How long a sum takes can give a secret away. We have it only in Stellar's local copy of the network, for tests and replays. There are no secrets in there. Stellar has to update it |
| [RUSTSEC-2026-0543](https://rustsec.org/advisories/RUSTSEC-2026-0543) | `chrono` | Nobody looks after it any more. It is on our list of packages, but no program of ours uses it |
| [RUSTSEC-2024-0436](https://rustsec.org/advisories/RUSTSEC-2024-0436) | `paste` | Nobody looks after it any more. It only helps to build Stellar's local copy of the network |

## npm audit: findings that stay

| Id | Where, and how many | Our answer |
|---|---|---|
| `GHSA-848j-6mx2-7j84`, low | `packages/web` 1 | [`elliptic`](https://github.com/advisories/GHSA-848j-6mx2-7j84) can make a bad signature that gives a key away. No version without this exists. It comes with the wallet kit, for a wallet that our site doesn't offer, and [it is not in the built site](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52146814944). npm counts it 14 times, once for each package that leads to it |

## CodeQL: findings that stay

For Rust it found nothing, and that says little. Its Rust rules look for the mistakes of web servers and know nothing about contracts.

| Rule | Where, and how many | Our answer |
|---|---|---|
| `js/insufficient-password-hash` | `scripts/lib.ts` 1 | It took the test network's public name for a password |
| `js/file-access-to-http` | `eval/real-loans/fetch-february.ts` 1, `scripts/race-report.ts` 1, `scripts/verify.ts` 1 | What we ask a server depends on a file. Yes: these look up the public transactions that are listed in this repository |
| `js/http-to-file-access` | `packages/census/src/capture-risk.mjs` 1, `scripts/attack-log.ts` 1, `scripts/forward-record.ts` 1 | An answer from the internet is written to a file. Yes: recording prices and answers is what these are for. They write data, and nothing runs it |
| `js/insecure-temporary-file` | `scripts/mutants/run.ts` 2 | Another user of the same computer could guess the name of a temporary folder. The name is fixed so that a second run is faster. One developer runs this on their own computer |
| `js/file-system-race` | `scripts/lib.ts` 1 | Two runs at the same moment could both make new keys. True. They are keys for the test network, and one person runs this |

## Check that the contracts were built from this code

GitHub builds the four contracts from this repository. If the result is the same, byte for byte, as [the files we published](../deployments/wasm), GitHub signs a statement: this workflow built this file from this commit. With the [GitHub command line tool](https://cli.github.com), signed in, anybody can ask for it:

```sh
gh attestation verify deployments/wasm/firebreak_door.wasm -R Dakshhhhh-ops/firebreak
```

It works just as well on a file that you fetch from the network yourself, here the price door:

```sh
stellar contract fetch --id CA7UJJA2GIF4RFSJPAYNANOEMEKP5L2MVEL4V3FBDTCSVLKNP6K6MZEZ --network testnet -o door.wasm
gh attestation verify door.wasm -R Dakshhhhh-ops/firebreak
```

We ran it on 27 December 2026 for all four contracts, both ways: it passed. With one byte added to the file it failed. To accept only a build of the main branch by [this one workflow](../.github/workflows/same-code.yml), add `--source-ref refs/heads/main --signer-workflow Dakshhhhh-ops/firebreak/.github/workflows/same-code.yml`.

The statement says where the bytes come from. It doesn't say that the code is good.
