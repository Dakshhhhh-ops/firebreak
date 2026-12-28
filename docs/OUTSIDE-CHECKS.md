# What tools made by others say about our code

Our tests, reviews and attacks are our own work. So since 27 December 2026 five tools written by other people look at the code too, on GitHub's machines. A run fails when a tool finds something that has no answer on this page. [All runs](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/outside-checks.yml): if you are signed in to GitHub, you can download the raw results there.

**These findings are from before version 2 of the price door and before the switch.** The last full run read our code of 27 December 2026, 19:35 UTC. The contracts that run on the test network now are newer. A new run is on its way.

**A tool is no audit.** It looks for kinds of mistakes that are known already. It can't tell whether our rule is a good rule, or whether the plan behind it holds. Nobody outside has audited Firebreak.

| Tool | What it looked at | Findings | Fixed | Stay |
|---|---|---|---|---|
| [Scout](https://github.com/CoinFabrik/scout-audit) 0.3.19, made for Stellar contracts | The eight contract packages we had then, without the switch, and not the helpers for our tests | 130 | 0 | 130 |
| [cargo audit](https://rustsec.org) 0.23.0, a public list of holes in Rust packages | All packages that our Rust programs and tests are built from | 5 | 1 | 4 |
| [cargo deny](https://github.com/EmbarkStudios/cargo-deny) 0.22.3, licences and origin | The same packages, against [our list](../deny.toml) | 0 | 0 | 0 |
| [npm audit](https://docs.npmjs.com/cli/commands/npm-audit) 10.9.9, a public list of holes in JavaScript packages | What our library, the website, the pool census and the example for apps install | 16 | 13 | 3 |
| [CodeQL](https://codeql.github.com) 2.27.7, by GitHub | All our TypeScript, JavaScript, Python and Rust, and the GitHub workflows | 13 | 3 | 10 |

That is 159 different findings, because Scout reports 5 places twice: 17 fixed, 142 left. A hole in a JavaScript package counts once for each of our own packages that installs it.

We found no fault among these in the contracts that were on the test network then, and changed nothing in them. That is our own reading of every finding. Nobody outside has confirmed it. Where a tool was right and it matters:

- The bot's journal used a version of SQLite with a known hole. **Fixed.**
- Our library, the website, the census and the example installed packages with known holes. None of these packages is in the site that visitors load. **13 of 16 fixed.** Three stay, [see below](#npm-audit-findings-that-stay).
- Our test runs took one helper in whatever version its author had published last. **Fixed.** Every helper now has one exact version.
- A pool with a strange name could break a table in our census report. **Fixed.**
- The price door gives no signal when its owner changes a ceiling. **Stays**, because a contract on the network can't be changed. [What to read instead](#what-to-read-when-the-door-is-silent).

## Fixed

| Finding | What it was | What we did |
|---|---|---|
| [RUSTSEC-2026-0459](https://rustsec.org/advisories/RUSTSEC-2026-0459), cargo audit | SQLite 3.53 and older can hand out leftover memory when it opens a pair of files that somebody has prepared. The bot keeps its journal in SQLite | New version, `rusqlite` 0.41 |
| [6746](https://github.com/advisories/GHSA-6746-99mh-37fc), [26pv](https://github.com/advisories/GHSA-26pv-57r2-4g6r), [rfgr](https://github.com/advisories/GHSA-rfgr-cjwv-66j6), [mc5p](https://github.com/advisories/GHSA-mc5p-3gj7-h877), [w5hq](https://github.com/advisories/GHSA-w5hq-g745-h8pq), [528h](https://github.com/advisories/GHSA-528h-pc64-c93x), [hqr4](https://github.com/advisories/GHSA-hqr4-qq8f-hg3x), [mjw6](https://github.com/advisories/GHSA-mjw6-4jj6-33hc), [mrhx](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5), npm audit | `axios`, `semver`, `es-toolkit`, `uuid`, `stream-json` and `zod`. They come with Stellar's library and with the wallet kit, for wallets that our site doesn't offer | New versions in the website, the census and the example. The built site is the same as before, byte for byte, so none of them was in it |
| `actions/unpinned-tag`, 2 times, CodeQL | A helper in our test runs was named by a version that its author can move | All helpers in all workflows are named by the hash of their code |
| `js/incomplete-sanitization`, CodeQL | A pool name with a backslash and a bar could break out of its cell in the census report | Both are escaped, with a test |

## Scout: findings that stay

`policy` stands for `contracts/firebreak-policy/src/lib.rs`, `policy/evidence.rs` for the file next to it, and so on. `guardian`, `policy`, `door` and `core` do the work. `thin-market-oracle` is our test price feed and `flash-receiver` the attacker's helper in our tests. `native` and `review` are experiments that run nowhere.

| Rule, and how bad Scout calls it | Where, and how many | Our answer |
|---|---|---|
| `integer_overflow_or_underflow`, critical | `core/decide.rs` 2, `core/math.rs` 6, `door` 12, `guardian` 1, `policy` 2, `policy/evidence.rs` 5, `thin-market-oracle` 1 | A sum could get too big for its place in memory. [All 29, by kind](#the-29-findings-that-scout-calls-critical) |
| `unsafe_unwrap`, medium | `door` 6, `guardian` 2, `native` 1, `policy` 2, `review` 4, `thin-market-oracle` 6 | The call stops if a value is missing. 16 of the 21 read what the contract stored when it was created, so it is there. The other 5 stop the call on purpose |
| `contract_import_dependency`, medium | `door` 4, `guardian` 4, `policy` 2 | We build against files of other contracts. That is the point: they are the exact files that run on the network, with [their hashes and origin](../vendor/README.md). Scout counts each of the 5 places twice |
| `avoid_vec_map_input`, medium | `door` 3, `guardian` 1, `thin-market-oracle` 2 | A list comes in unchecked. The door reads every entry before it opens, so a wrong one stops the call, and Blend checks the same list again. The others need the signature of the owners or of the test feed's admin |
| `dos_unexpected_revert_with_storage`, medium | `policy` 1, `thin-market-oracle` 3 | Anybody could make a stored list grow. Not here: only the owners can add to it, and it ends at 8. The test feed keeps at most 64 prices for each asset its admin added |
| `dynamic_storage`, medium | `thin-market-oracle` 4 | The same lists in the test feed |
| `unsafe_map_get`, medium | `door` 2, `policy/evidence.rs` 1, `review` 1 | Reading a table could stop the call. In the door it reads Blend's answer, and if that is broken nobody should borrow. In the policy it takes any value, so it can't stop. In the experiment a missing entry should stop the call |
| `ineffective_extend_ttl`, medium | `door` 1, `native` 1 | An entry is kept alive on every use, so it never runs out by itself. Nothing relies on that: both store the time and look at it |
| `storage_change_events`, suggestion | `door` 6, `guardian` 13, `native` 1, `policy` 6, `review` 1, `thin-market-oracle` 4 | Leave a public note, an event, when something stored changes. **Right for the door:** when its owner sets [a new ceiling](https://stellar.expert/explorer/testnet/tx/3d8091210e281648d585fedf23b147da62cce2e08cc6967027e5c711494bf8f6), there is none. [What to read instead](#what-to-read-when-the-door-is-silent). For loans, and when the door [takes over a pool](https://stellar.expert/explorer/testnet/tx/62d194803c609f871afeaee5a3ced51255c66a209a844d3dfe37d4e57ef771b0) or changes its settings, Blend writes one. For the policy and the guardian it is a false alarm: they do write events, and Scout knows only the older way to do it. One of the 19, `policy_release`, writes none, but the policy writes one in the same call. The test feed and the two experiments write none, which is true and harms nobody |
| `assert_violation`, suggestion | `native` 5, `review` 6 | The call stops without an error number. True, and harmless in an experiment |
| `soroban_version`, suggestion | `core` 1, `door` 1, `flash-receiver` 1, `guardian` 1, `native` 1, `policy` 1, `review` 1, `thin-market-oracle` 1 | Use Stellar's newest toolkit, 30.1.0. We do (`Cargo.lock`). Scout reads the oldest version we allow |

### What to read when the door is silent

Ask the door for its rule. That is free and needs no key. Here for the test USDC in [our recorded attack](PROOF.md#the-price-door):

```sh
stellar contract invoke --id CARCECMN7DRBIK62HURREJA6HS7AONU2THNUXVJKPZ4S4FSPKQ2BXGAS --network testnet --source-account GBW4N4PDM3UQPKG2EC3YMSYU77CAPMMLX5UCNC5KT7EZUQDR2VIUIOMX --send=no -- rule --asset CADSGUUB7IN4CX2RLDEZALOLJEAIXIA6VUODHNWKZT4G46NWG3WCVFYW
```

It answered `{"cap":"25000000000","feed_decimals":14,"max_gap_bps":100}` on 27 December 2026: at most 2,500 USDC an hour, and at most 1% between the price the door has judged and the price the pool itself uses. To see when it changed, look through the door's transactions for calls of `set_rule`. A next version of the door should write an event.

### What Scout can't tell us

One of its 39 rules did not work. `known_vulnerabilities` could not read its own list, and cargo audit reads the same one. Since 24 December 2026 this version of Scout no longer builds as published, so our run adds one word (`--locked`) to its build script. Our code and its toolkit are the same as in our builds. The compiler is Scout's own.

## The 29 findings that Scout calls critical

All 29 come from one rule, `integer_overflow_or_underflow`: a sum could get too big for its place in memory. Our builds check every sum (`overflow-checks` in [Cargo.toml](../Cargo.toml)), so such a call stops and is undone. It never goes on with a wrong number. The question left is whether a stranger could use that to block the emergency stop or the door. We went through all 29 and found no way. **We judged this ourselves. Nobody outside has confirmed it.**

| Kind, and how many | Lines | Why it can't be reached |
|---|---|---|
| Counting the entries of a list, 7 | `core/decide.rs` 143, 178; `policy/evidence.rs` 56, 57, 159, 170, 189 | Every list has a fixed end: 20 prices, 4 second price sources, 700 bytes |
| Taking one number from another, 7 | `core/math.rs` 17, 30, 45, 47; `door` 204, 244, 246 | The line before has checked which one is larger, or neither is below zero. Then the difference always fits |
| Halving, and rounding up, 2 | `core/math.rs` 19; `door` 225 | The result is never above a number that was there before |
| No sum at all, 2 | `core/math.rs` 14; `door` 330 | One asks whether a number is odd, the other compares bits |
| The place of an asset in a row of 32 bits, 3 | `door` 194, 219, 300 | Blend allows [30 assets](https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/constants.rs#L16) in a pool |
| Counting stops, 2 | `guardian` 440, `policy` 380 | The counter ends after 4,294,967,296 stops. With one every five seconds that takes 680 years |
| One setting times another, 1 | `policy` 109 | Each has 32 bits, and the result has room for 128 |
| Time between two prices of the test feed, 1 | `thin-market-oracle` 205 | Whoever creates the feed sets it once. Ours is five minutes. It would have to be about three years |
| Amounts of tokens, 4 | `door` 346, 358, 359, 560 | These depend on what a stranger does. One account can hold at most 9.2 × 10^18 of a Stellar token's smallest units, and the sum has room for millions of times that. The pool's owner picks the tokens. If somebody could make that many, their own request would stop and be undone, and nobody else's |

## cargo audit: findings that stay

None of these four packages is in the contracts. The list for the tool is [.cargo/audit.toml](../.cargo/audit.toml).

| Id | Package | Our answer |
|---|---|---|
| [RUSTSEC-2026-0620](https://rustsec.org/advisories/RUSTSEC-2026-0620) | `curve25519-dalek` 4.1.3 | It signs for the bot. The mistake needs an experimental compiler, and ours is fixed to a stable one. A corrected 4.1.4 came out on 26 December 2026. That is too new for the code that signs. We will take it when it has been out for a while |
| [RUSTSEC-2026-0387](https://rustsec.org/advisories/RUSTSEC-2026-0387) | `crypto-bigint` 0.5.5 | How long a sum takes can give a secret away. We have it only in Stellar's local copy of the network, for tests and replays. There are no secrets in there. Stellar has to update it |
| [RUSTSEC-2026-0543](https://rustsec.org/advisories/RUSTSEC-2026-0543) | `chrono` | Nobody looks after it any more. It is on our list of packages, but no program of ours uses it |
| [RUSTSEC-2024-0436](https://rustsec.org/advisories/RUSTSEC-2024-0436) | `paste` | Nobody looks after it any more. It only helps to build Stellar's local copy of the network |

## npm audit: findings that stay

| Id | Where, and how many | Our answer |
|---|---|---|
| `GHSA-6746-99mh-37fc`, high | `packages/sdk` 1 | [`axios`](https://github.com/advisories/GHSA-6746-99mh-37fc) can crash a program that already has another kind of hole. Stellar's library brings it along, but our code never loads it. The new version is ready and waits: our [live test](../eval/forward/RULE.md) installs this package until 29 December 2026, 16:00 UTC, and nothing it uses may change while it runs |
| `GHSA-26pv-57r2-4g6r`, medium | `packages/sdk` 1 | [`axios`](https://github.com/advisories/GHSA-26pv-57r2-4g6r) can send a request to a stranger's address, if that stranger may choose part of the address. The same answer |
| `GHSA-848j-6mx2-7j84`, low | `packages/web` 1 | [`elliptic`](https://github.com/advisories/GHSA-848j-6mx2-7j84) can make a bad signature that gives a key away. No version without this exists. It comes with the wallet kit, for a wallet that our site doesn't offer, and [it is not in the built site](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52151407171). npm counts it 14 times, once for each package that leads to it |

## CodeQL: findings that stay

In Rust, Python and the workflows nothing is left. For Rust that says little: CodeQL's rules for it look for the mistakes of web servers and know nothing about contracts.

| Rule | Where, and how many | Our answer |
|---|---|---|
| `js/insufficient-password-hash` | `scripts/lib.ts` 1 | It took the test network's public name for a password |
| `js/file-access-to-http` | `eval/real-loans/fetch-february.ts` 1, `scripts/race-report.ts` 1, `scripts/verify.ts` 1 | What we ask a server depends on a file. Yes: these look up the public transactions that are listed in this repository |
| `js/http-to-file-access` | `packages/census/src/capture-risk.mjs` 1, `scripts/attack-log.ts` 1, `scripts/forward-record.ts` 1 | An answer from the internet is written to a file. Yes: recording prices and answers is what these are for. They write data, and nothing runs it |
| `js/insecure-temporary-file` | `scripts/mutants/run.ts` 2 | Another user of the same computer could guess the name of a temporary folder. The name is fixed so that a second run is faster. It runs on one developer's computer, and on GitHub's machines, which are thrown away after each run |
| `js/file-system-race` | `scripts/lib.ts` 1 | Two runs at the same moment could both make new keys. True. They are keys for the test network, and one person runs this |

## Check that the contracts were built from this code

GitHub builds the five contracts from this repository. If the result is the same, byte for byte, as [the files we published](../deployments/wasm), GitHub signs a statement: this workflow built this file from this commit. With the [GitHub command line tool](https://cli.github.com), signed in, anybody can ask for it:

```sh
gh attestation verify deployments/wasm/firebreak_door.wasm -R Dakshhhhh-ops/firebreak
```

It works just as well on a file that you fetch from the network yourself, here the price door:

```sh
stellar contract fetch --id CARCECMN7DRBIK62HURREJA6HS7AONU2THNUXVJKPZ4S4FSPKQ2BXGAS --network testnet -o door.wasm
gh attestation verify door.wasm -R Dakshhhhh-ops/firebreak
```

On 27 December 2026 it passed for the five contracts of that day, with version 2 of the door, as files. It also passed for the door and the switch as fetched from the test network. With one byte added to the door's file it failed. To accept only a build of the main branch by [this one workflow](../.github/workflows/same-code.yml), add `--source-ref refs/heads/main --signer-workflow Dakshhhhh-ops/firebreak/.github/workflows/same-code.yml`.

The statement says where the bytes come from. It doesn't say that the code is good. Explorers such as stellar.expert don't mark our contracts as verified. The usual way asks for the name of this repository inside the file ([SEP-55](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0055.md), a draft). That would be a new file, so a new contract on the network.
