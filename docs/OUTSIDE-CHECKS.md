# What tools made by others say about our code

Our tests, reviews and attacks are our own work. So since 27 December 2026 five tools written by other people look at the code too, on GitHub's machines. A run fails when a tool finds something that has no answer on this page. [The last full run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52395970149), [all runs](https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/outside-checks.yml): if you are signed in to GitHub, you can download the raw results there.

**Latest run: [31 December 2026](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52935490892), at `f92a9fd`, with owner-delay version 4; it passed. Before it, [31 December](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52875818179) at `c7c5123`, with the owner delay's freeze, passed. The run before, [30 December](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52842983932) at `3283ce0`, passed too. Last full run written up here: 29 December 2026.** It read the contracts as they stand at commit [`259c488`](https://github.com/Dakshhhhh-ops/firebreak/tree/259c4888b15b71cb18a6a9a6044a8d79589850bb/contracts) and passed. Since the run before, only the comment at the top of the lock's `lib.rs` changed, and the default build: it was then the lock of 28 December 2026. The built files are byte for byte the ones on the test network. The current lock, v3, changed the lock's `lib.rs` after this run. [A later run on `v3-head`](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52499191978) read v3 and passed. The one new finding it brings is in the table below. The run before that, [on 28 December](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52367161725), read commit [`26262be`](https://github.com/Dakshhhhh-ops/firebreak/tree/26262bee7bd90d460a295abea0e8e0ef0d136ac3/contracts) and passed too: every finding has an answer here. **Eight runs that day failed before findings had an answer or a repair** (GitHub shows the first CodeQL one as cancelled: CodeQL failed in it, and Scout was stopped): [21 in the check for any app](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52363528586), [nine in the lock's new rule](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52298292665), and CodeQL's in our pages, scripts and tests ([five](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52324863039), [three](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52336742443), [one](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52343187955), [one](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52347949413), [two](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52360022202), [one](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52378284568)). On 29 December [a run on our branch `any-app`](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52437307612) ended red too: Scout's two findings in the new translator `reflector-name` had no answer yet. They have one now.

[Each file by its hash](#the-code-that-was-read). When one of them changes, [our tests](../.github/workflows/ci.yml) fail until the tools have read it again. We added that because an earlier run was older than version 2 and the switch, and for some hours this page did not say so. [The long version of this page](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/docs/OUTSIDE-CHECKS.md).

**A mistake of ours, 28 December 2026.** In [this run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52295611779) Scout passed the new lock without having read its new rule (GitHub shows the run as cancelled, because its CodeQL job was stopped). The rule was not on our main branch yet, but the test network had it. Scout reads only what it builds, and it builds every contract without its default features, so without that rule. Now it reads the lock twice: the earlier lock, and the current lock by name.

**A tool is no audit.** It looks for kinds of mistakes that are known already. It can't tell whether our rule is a good rule, or whether the plan behind it holds. Nobody outside has audited Firebreak.

| Tool | What it looked at | Findings | Fixed | Stay |
|---|---|---|---|---|
| [Scout](https://github.com/CoinFabrik/scout-audit) 0.3.19, made for Stellar contracts | All fifteen of our contract packages, not the code of our tests, and the lock twice: the scan of all contracts reads the earlier lock, and a scan of its own reads today's | 189 | 0 | 189 |
| [cargo audit](https://rustsec.org) 0.23.0, a public list of holes in Rust packages | All packages that our Rust programs and tests are built from | 5 | 1 | 4 |
| [cargo deny](https://github.com/EmbarkStudios/cargo-deny) 0.22.3, licences and origin | The same packages, against [our list](../deny.toml) | 0 | 0 | 0 |
| [npm audit](https://docs.npmjs.com/cli/commands/npm-audit) 10.9.9, a public list of holes in JavaScript packages | What our two libraries, the website, the pool census, the example for apps and the test with ten simulated visitors install | 20 | 19 | 1 |
| [CodeQL](https://codeql.github.com) 2.27.7, by GitHub | All our TypeScript, JavaScript, Python and Rust, and the GitHub workflows | 43 | 15 | 28 |

That is 249 different findings, because Scout reports 8 places twice: 35 fixed, 214 left. An option of the lock that was never deployed had a list of its own here until 28 December 2026, 36 Scout reports that mostly repeated the ones below and were never in these totals. That option and its list are gone ([the last state](https://github.com/Dakshhhhh-ops/firebreak/blob/52db578d25901e94cd08b0a9afdde7c9a91a61e9/docs/OUTSIDE-CHECKS.md#candidate-lock)). Fewer reports because code is gone does not mean that anything was fixed. One more is out of the count: CodeQL no longer reports it since we changed `scripts/attack-log.ts`, but we never set out to repair it, and the script still writes its files. A hole in a JavaScript package counts once for each of our own packages that installs it.

We found no fault in the contracts on the test network among these, and changed nothing in them. That is our own reading of every finding. Nobody outside has confirmed it. Where a tool was right and it matters:

- The bot's journal used a version of SQLite with a known hole. **Fixed.**
- Our library, the website, the census and the example installed packages with known holes. None of these packages is in the site that visitors load. **19 of 20 fixed.** One stays, [see below](#npm-audit-findings-that-stay).
- Our test runs took one helper in whatever version its author had published last. **Fixed.** Every helper now has one exact version.
- A pool with a strange name could break a table in our census report. **Fixed.**
- The lock gives no signal when its owner changes a ceiling, and the switch gives none of its own. **Stays**, because a contract on the network can't be changed. [What to read instead](#what-to-read-when-the-lock-is-silent).

## Fixed

| Finding | What it was | What we did |
|---|---|---|
| [RUSTSEC-2026-0459](https://rustsec.org/advisories/RUSTSEC-2026-0459), cargo audit | SQLite 3.53 and older can hand out leftover memory when it opens a pair of files that somebody has prepared. The bot keeps its journal in SQLite | New version, `rusqlite` 0.41 |
| [6746](https://github.com/advisories/GHSA-6746-99mh-37fc), [26pv](https://github.com/advisories/GHSA-26pv-57r2-4g6r), [rfgr](https://github.com/advisories/GHSA-rfgr-cjwv-66j6), [mc5p](https://github.com/advisories/GHSA-mc5p-3gj7-h877), [w5hq](https://github.com/advisories/GHSA-w5hq-g745-h8pq), [528h](https://github.com/advisories/GHSA-528h-pc64-c93x), [hqr4](https://github.com/advisories/GHSA-hqr4-qq8f-hg3x), [mjw6](https://github.com/advisories/GHSA-mjw6-4jj6-33hc), [mrhx](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5), npm audit | `axios`, `semver`, `es-toolkit`, `uuid`, `stream-json` and `zod`. They come with Stellar's library and with the wallet kit, for wallets that our site doesn't offer | New versions in the website, the census and the example. The built site is the same as before, byte for byte, so none of them was in it |
| [rx28](https://github.com/advisories/GHSA-rx28-c24h-x234), [w7p6](https://github.com/advisories/GHSA-w7p6-25gg-jppr), npm audit, 31 December 2026 | `ws` 8.23.1, which `viem` pins inside the website's wallet kit, can be made to run out of memory or stop on a bad frame | `ws` 8.23.2 or later for `viem`, by an override in `packages/web/package.json` |
| [8862](https://github.com/advisories/GHSA-8862-65x6-997w), [25qv](https://github.com/advisories/GHSA-25qv-j4h4-x525), npm audit, 31 December 2026 | `ws` 8.23.2 and 7.5.15 inside the website's wallet kit, published the same day: a stranger's frames can block or exhaust a WebSocket server. | `ws` 8.23.4 and 7.5.16 in `packages/web/package-lock.json` |
| `actions/unpinned-tag`, 2 times, CodeQL | A helper in our test runs was named by a version that its author can move | All helpers in all workflows are named by the hash of their code |
| `js/incomplete-sanitization`, CodeQL | A pool name with a backslash and a bar could break out of its cell in the census report | Both are escaped, with a test |
| `js/incomplete-sanitization` and `js/incomplete-multi-character-sanitization`, CodeQL | Four of our tests cleaned or compared text in a way that can miss a part. They read only our own pages | Two now replace every place, one no longer needs the step, and one cuts the text at every tag |
| `js/regex/missing-regexp-anchor`, CodeQL | The list of who reads price feeds looks for function names with "price", "oracle" or "quote" in them, or with "rate" at the end. The pattern was right, but easy to misread | "At the end" is now a step of its own. It finds the same names |
| `js/biased-cryptographic-random`, CodeQL | The page "Run our tests" made its first seed from a random number for secrets in a way that favours some seeds a little | The seed is no secret, so it now comes from the usual random number |
| `js/file-access-to-http` in `scripts/verify.ts`, CodeQL | One of our checks asked a server about an account whose address it takes from our record file. Harmless | The check now reads the account from the ledger through our library, because that server was down for hours |

The [integration review](#review-of-the-173-outstanding-findings) addressed five additional CodeQL reports. The visitor checker compares origins, the two mutation paths live under the checkout, and two record writers now serialize updates. The previous register remains available at the base revision.

## Scout: findings that stay

`policy` stands for `contracts/firebreak-policy/src/lib.rs`, `policy/evidence.rs` for the file next to it, and so on. `guardian`, `policy`, `door` and `core` do the work. `thin-market-oracle` is our test price feed and `flash-receiver` the attacker's helper in our tests. `native` and `review` are experiments that run nowhere, and `guarded-feed` is a price feed that we wrote for [one comparison](WHY-NOT-A-FEED.md). `check` is [the check that any app can use](ANY-APP.md). `sample-vault` and `sample-sale` are two examples of such an app, for the test network and not for real money. `feed` is [a price feed with no owner](../contracts/firebreak-feed/src/lib.rs) that asks the check, on the test network only. `reflector-name` asks Reflector's test-network feed for XLM by its short name, for [one record](ANY-APP.md#real-feeds-on-the-test-network).

| Rule, and how bad Scout calls it | Where, and how many | Our answer |
|---|---|---|
| `integer_overflow_or_underflow`, critical | `core/decide.rs` 2, `core/math.rs` 6, `door` 15, `guardian` 1, `policy` 2, `policy/evidence.rs` 5, `thin-market-oracle` 1, `check` 1, `sample-vault` 6 | A sum could get too big for its place in memory. [All 39, by kind](#the-39-findings-that-scout-calls-critical) |
| `unsafe_unwrap`, medium | `door` 7, `guardian` 2, `native` 1, `policy` 2, `review` 4, `switch` 1, `thin-market-oracle` 6, `guarded-feed` 1, `sample-vault` 4, `sample-sale` 2, `feed` 1, `reflector-name` 1 | The call stops if a value is missing. 21 of the 32 read what the contract stored when it was created, so it is there. Nine more stop the call on purpose. Four of these are in the two examples: when there is no price, or when an amount times a price gets too big. One, in the lock's new rule, reads the settings of an asset. The lock has asked for the same settings earlier in the call, and refuses if there are none. The switch reads everything it has stored through its one line. All of that is there from the start, but for one value: which status the owners want. That comes with `hand_over`, the first step of taking over a pool. Before it, a call that needs the value stops and is undone |
| `contract_import_dependency`, medium | `door` 4, `guardian` 4, `policy` 2, `switch` 4, `check` 2 | We build against files of other contracts. That is the point: they are the exact files that run on the network, with [their hashes and origin](../vendor/README.md). Scout counts each of the 8 places twice |
| `avoid_vec_map_input`, medium | `door` 3, `guardian` 1, `switch` 3, `thin-market-oracle` 2 | A list comes in unchecked. The lock reads every entry before it opens, so a wrong one stops the call, and Blend checks the same list again. The switch passes a list on only for whoever is in charge of it, which is the lock once it is installed, and Blend checks that list too. Its third such call refuses every list. The others need the signature of the owners or of the test feed's admin |
| `dos_unexpected_revert_with_storage`, medium | `door` 1, `policy` 1, `thin-market-oracle` 3, `guarded-feed` 2 | Anybody could make a stored list grow. Not here: only the owners can add to it, and it ends at 8. The test feed keeps at most 64 prices for each asset its admin added. `guarded-feed` stores its list of sources once, when it is created. Its other list holds one price for each source, and is gone after the call. The lock's list is of that kind too: one entry for each asset of the pool, never stored |
| `dynamic_storage`, medium | `thin-market-oracle` 4 | The same lists in the test feed |
| `unsafe_map_get`, medium | `door` 4, `policy/evidence.rs` 1, `review` 1 | Reading a table could stop the call. Two of the lock's four read Blend's answer, and if that is broken nobody should borrow. The third, in the new rule, takes nought if there is no entry. The fourth needs the price range of every asset that the borrower still holds. The lock checks just before that it has judged them all. A request that only brings something in has no ranges, but it never gets to this line. Repaying, adding collateral and ending one's own liquidation go through [at false prices](../contracts/firebreak-door/src/test/search.rs) in our tests. In the policy it takes any value, so it can't stop. In the experiment a missing entry should stop the call |
| `divide_before_multiply`, medium | `door` 1 | Dividing first loses the last digit. In the new rule that happens to the collateral, which is rounded down, while the debt is rounded up. So what is lost counts against the borrower, never against the pool |
| `ineffective_extend_ttl`, medium | `door` 1, `native` 1 | An entry is kept alive on every use, so it never runs out by itself. Nothing relies on that: both store the time and look at it |
| `storage_change_events`, suggestion | `door` 7, `guardian` 13, `native` 1, `policy` 6, `review` 1, `switch` 6, `thin-market-oracle` 4, `sample-vault` 3 | Leave a public note, an event, when something stored changes. **Right for the lock:** when its owner sets [a new ceiling](https://stellar.expert/explorer/testnet/tx/3d8091210e281648d585fedf23b147da62cce2e08cc6967027e5c711494bf8f6), there is none, and none when it switches its strict mode for second sources on or off; `require_all_refs` reads it. [What to read instead](#what-to-read-when-the-lock-is-silent). For loans, and when the lock [takes over a pool](https://stellar.expert/explorer/testnet/tx/62d194803c609f871afeaee5a3ced51255c66a209a844d3dfe37d4e57ef771b0) or changes its settings, Blend writes one. **Right for the switch too:** it writes none. The pool writes one whenever [its status is set](https://stellar.expert/explorer/testnet/tx/5baa604b0577a0ae6d4dd5d94e2ec3fa607001d6cb09eeb125f9396c6fde248c), and the status admin whenever [it gets a new owner](https://stellar.expert/explorer/testnet/tx/e919a35085def9a350f254f6d86717684883be875402e1f0ab37789696f3b055). [What no note shows](#what-to-read-when-the-lock-is-silent). For the policy and the guardian it is a false alarm: they do write events, and Scout knows only the older way to do it. One of the 19, `policy_release`, writes none, but the policy writes one in the same call. The test feed, the two experiments and the sample vault write none, which is true and harms nobody. An app for real money should |
| `assert_violation`, suggestion | `native` 5, `review` 6, `guarded-feed` 2 | The call stops without an error number. True, and harmless in an experiment. In `guarded-feed` both refuse a wrong list of sources while it is being created |
| `unused_return_enum`, minor | `switch` 3 | Three calls can only refuse, which could be a mistake. Here it is meant: a status admin can't add an asset or pay rewards. The calls exist because the lock passes its owner's requests on, and the owner should get a clear no |
| `soroban_version`, suggestion | `core` 1, `door` 1, `flash-receiver` 1, `guardian` 1, `guarded-feed` 1, `native` 1, `policy` 1, `review` 1, `switch` 1, `thin-market-oracle` 1, `check` 1, `sample-vault` 1, `sample-sale` 1, `feed` 1, `reflector-name` 1, `owner-delay` 1 | Use Stellar's newest toolkit, 30.1.0. We do (`Cargo.lock`). Scout reads the oldest version we allow |

### What to read when the lock is silent

Ask the lock for its rule. That is free and needs no key. Here for the test USDC in [our recorded attack](PROOF.md#the-lock):

```sh
stellar contract invoke --id CARCECMN7DRBIK62HURREJA6HS7AONU2THNUXVJKPZ4S4FSPKQ2BXGAS --network testnet --source-account GBW4N4PDM3UQPKG2EC3YMSYU77CAPMMLX5UCNC5KT7EZUQDR2VIUIOMX --send=no -- rule --asset CADSGUUB7IN4CX2RLDEZALOLJEAIXIA6VUODHNWKZT4G46NWG3WCVFYW
```

It answered `{"cap":"25000000000","feed_decimals":14,"max_gap_bps":100}` on 27 December 2026: at most 2,500 USDC an hour, and at most 1% between the price the lock has judged and the price the pool itself uses. To see when it changed, look through the lock's transactions for calls of `set_rule`. A next version of the lock should write an event.

The switch has free questions as well: `owner`, `owners_status`, `closed_status` and `get_admin`, which names the lock in charge. Two things leave no note and only show in its transactions or its stored data: whom it offers its own role to, and a closed status that is chosen while the lock is not in charge. Once somebody takes the role, `get_admin` says who.

### What Scout can't tell us

One of its 39 rules did not work. `known_vulnerabilities` could not read its own list, and cargo audit reads the same one. Since 24 December 2026 this version of Scout no longer builds as published, so our run adds one word (`--locked`) to its build script. Our code and its toolkit are the same as in our builds. The compiler is Scout's own.

## The 39 findings that Scout calls critical

All 39 come from one rule, `integer_overflow_or_underflow`: a sum could get too big for its place in memory. Our builds check every sum (`overflow-checks` in [Cargo.toml](../Cargo.toml)), so such a call stops and is undone. It never goes on with a wrong number. The question left is whether a stranger could use that to block the emergency stop or the lock. We went through all 39 and found no way. None of them is in the switch. **We judged this ourselves. Nobody outside has confirmed it.**

| Kind, and how many | Lines | Why it can't be reached |
|---|---|---|
| Counting the entries of a list, 7 | `core/decide.rs` 143, 178; `policy/evidence.rs` 56, 57, 159, 170, 189 | Every list has a fixed end: 20 prices, 4 second price sources, 700 bytes |
| Taking one number from another, 8 | `core/math.rs` 17, 30, 45, 47; `door` 238, 278, 280, 380 | The line before has checked which one is larger, or neither is below zero. Then the difference always fits |
| Halving, and rounding up, 2 | `core/math.rs` 19; `door` 259 | The result is never above a number that was there before |
| No sum at all, 2 | `core/math.rs` 14; `door` 474 | One asks whether a number is odd, the other compares bits |
| The place of an asset in a row of 32 bits, 2 | `door` 228, 253 | Blend allows [30 assets](https://github.com/blend-capital/blend-contracts-v2/blob/0bf9b74d22affa230554c0422d29936011c61e75/pool/src/constants.rs#L16) in a pool. Line 418 does the same. Scout named it in version 1 and no longer does, and the answer is the same |
| Counting stops, 2 | `guardian` 440, `policy` 380 | The counter ends after 4,294,967,296 stops. With one every five seconds that takes 680 years |
| One setting times another, 1 | `policy` 109 | Each has 32 bits, and the result has room for 128 |
| A setting plus one, 1 | `door` 343 | How many earlier prices to look at. The policy contract accepts at most 19 |
| Decimals taken from 36, 1 | `door` 386 | It stops if the feed and the token have more than 36 together. Then nobody gets a loan on that asset. The pool's owners choose both, and [the page about the rule](WORST-PRICE.md#what-it-costs-honest-people) says so |
| Time between two prices of the test feed, 1 | `thin-market-oracle` 205 | Whoever creates the feed sets it once. Ours is five minutes. It would have to be about three years |
| The same plus one in the check for any app, 1 | `check` 113 | The app's own copy of the policy contract accepts at most 19 here too |
| Amounts in the sample vault, 5 | `sample-vault` 72, 140, 141, 160, 174 | Two are taken from a larger number, which the line before makes sure of. Two add what a stranger names, and one doubles the debt's worth. If that gets too big, the stranger's own call stops and is undone |
| Ten to the power of the feed's decimals, 1 | `sample-vault` 72 | Whoever creates the vault picks the feed. With more than 38 decimals nobody would get a loan. Ours has 14 |
| Amounts of tokens, 5 | `door` 377, 490, 513, 515, 728 | These depend on what a stranger does. One account can hold at most 9.2 × 10^18 of a Stellar token's smallest units, and the sum has room for millions of times that. The pool's owner picks the tokens. If somebody could make that many, their own request would stop and be undone, and nobody else's. With other tokens the end comes sooner: in the new rule it is 170 million of a token with 18 decimals |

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
| `GHSA-848j-6mx2-7j84`, low | `packages/web` 1 | [`elliptic`](https://github.com/advisories/GHSA-848j-6mx2-7j84) can make a bad signature that gives a key away. No version without this exists. It comes with the wallet kit, for a wallet that our site doesn't offer, and [it is not in the built site](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52151407171). npm counts it 14 times, once for each package that leads to it |

## CodeQL: findings that stay

28 findings stay, each answered in the table below. The check fails when CodeQL's count for a file differs from the table. All are in our TypeScript and JavaScript, and none in Rust, Python or the workflows. For Rust that says little: CodeQL's rules for it look for the mistakes of web servers and know nothing about contracts.

| Rule | Where, and how many | Our answer |
|---|---|---|
| `js/insufficient-password-hash` | `scripts/lib.ts` 1, `scripts/verify-claims.ts` 1 | It took a network's public name for a password: the test network's, and through `lib.ts` the main network's for `mainnet-prepare.ts` |
| `js/file-access-to-http` | `eval/attacks-elsewhere/fetch-prices.ts` 1, `eval/attacks-elsewhere/fetch-quiet.ts` 1, `eval/real-loans/fetch-february.ts` 1, `packages/web/src/lab/planted.ts` 1, `scripts/liquidation-pair.ts` 1, `scripts/pool-settings.ts` 1, `scripts/race-report.ts` 1, `scripts/ten-users-chain.ts` 1 | What we ask a server depends on a file. Yes: these look up public transactions, blocks, prices, the holders of our test token and what our test contracts store, all by names that are listed in this repository. One of them also takes the server's address from there. `planted.ts` runs on our page: it loads a lock with a planted mistake from our own site, by its name in a list on the same site, and runs it only if its SHA-256 is the one in that list |
| `js/missing-origin-check` | `packages/web/src/lab/worker.ts` 1, `packages/web/src/real/worker.ts` 1 | The programs that run the tests and the copy of a real pool in the background don't ask who sent them a message. Only the page that started one can send it one: each is a worker of its own, not a window that another site could reach |
| `js/http-to-file-access` | `eval/census/run.ts` 2, `eval/mainnet-copy/fetch.ts` 1, `eval/mainnet-replay/replay.ts` 1, `packages/census/src/capture-risk.mjs` 1, `packages/census/src/depositors.ts` 1, `scripts/forward-record.ts` 1, `scripts/lib.ts` 1, `scripts/newcomer.ts` 1, `scripts/ten-users.ts` 1, `scripts/ten-visitors/visitors.ts` 3, `scripts/wall-of-thieves.ts` 3 | An answer from the internet is written to a file. Yes: these are there to record prices, answers, what simulated users, visitors and our robot did and saw, and what was taken from our test pools, and the mainnet prices the replay reads, and the state that real mainnet requests met, for their replay. They write data, and nothing runs it. `lib.ts` saves what the test network returned for each of our own transactions, in deployments/evidence. `depositors.ts` keeps the public addresses that have a deposit. The name of its file is fixed, git ignores the file, and its addresses are used only to ask a public server about them |

## The code that was read

These are the contracts' own files, without tests, as they stand now. [A later run on our branch `v3-head`](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52499191978), at commit [`3e2681c`](https://github.com/Dakshhhhh-ops/firebreak/tree/3e2681c6a2178ae01aa2df9ab20bc1eda25fcbe6/contracts), read exactly these, v3's `lib.rs` too, and passed. The run at `259c488` read the lock of 28 December 2026 in that file, `1fbe4a0249487c85efb9080e5c0f2ec412558c20`. The hash is git's own, so `git hash-object <file>` gives the same one. `node scripts/outside-checks.ts read` compares all of them.

| File | Hash |
|---|---|
| `contracts/firebreak-check/src/lib.rs` | `ceee5d5ac6570add0b96de02934327927a0696a7` |
| `contracts/firebreak-core/src/decide.rs` | `af440a03ce0ada1ab41ecd706d6ddd39b4929c6e` |
| `contracts/firebreak-core/src/lib.rs` | `c38608c52824dc3c3132a3a4771b0baad84ed7c6` |
| `contracts/firebreak-core/src/math.rs` | `27069a7dce85c756a3192526ad306e50773a96d4` |
| `contracts/firebreak-door/src/lib.rs` | `94beb960bf85e3d483f954817f26773962f631be` |
| `contracts/firebreak-feed/src/lib.rs` | `808daa6816ddb6cd698c60371161cd3072a58062` |
| `contracts/firebreak-guardian/src/lib.rs` | `641fff1deb87968d9b0f94258f508f86fa50a3d8` |
| `contracts/firebreak-policy/src/evidence.rs` | `52a42404f8e8966e7f4998ad162222eac4075fca` |
| `contracts/firebreak-policy/src/lib.rs` | `5ff8b9aa8e481f08e267a270bda6d5b84d4b8a2b` |
| `contracts/firebreak-policy/src/types.rs` | `9cb7f6d5042841c5801036614915b3ffe1980fb9` |
| `contracts/firebreak-switch/src/lib.rs` | `895fc8467836b73241dba1780f311e34691a2bc4` |
| `contracts/owner-delay/src/lib.rs` | `61a84378cc7acb1e5aa33f69ed79d6c5e815d3bc` |
| `contracts/fixtures/flash-receiver/src/lib.rs` | `02596f1dceb75f95d749f1310574225549203884` |
| `contracts/fixtures/guarded-feed/src/lib.rs` | `a3d8402f09d338380b220a6b4d4e153ef0a2c443` |
| `contracts/fixtures/reflector-name/src/lib.rs` | `213146e020ae6570279163cb637cac1a4689a360` |
| `contracts/fixtures/sample-sale/src/lib.rs` | `29801f0e72df8451ef6b5942aef1391a78044962` |
| `contracts/fixtures/sample-vault/src/lib.rs` | `2bde9be100e39c64873ce65b2c71c9929c24aa3c` |
| `contracts/fixtures/thin-market-oracle/src/lib.rs` | `c16a684b73d2a23950af0f079daad9fbb5e7fb45` |
| `experiments/firebreak-native/src/lib.rs` | `1afcde0090f376a136e7c88d35359ca5009062c4` |
| `experiments/firebreak-review/src/lib.rs` | `0eb3d2e633c41e0e1f927d9f359766a33e674879` |

## Check that the contracts were built from this code

GitHub builds the five contracts from this repository. If the result is the same, byte for byte, as [the files we published](../deployments/wasm), GitHub signs a statement: this workflow built this file from this commit. With the [GitHub command line tool](https://cli.github.com), signed in, anybody can ask for it:

```sh
gh attestation verify deployments/wasm/firebreak_door.wasm -R Dakshhhhh-ops/firebreak
```

It works just as well on a file that you fetch from the network yourself, here the lock:

```sh
stellar contract fetch --id CARCECMN7DRBIK62HURREJA6HS7AONU2THNUXVJKPZ4S4FSPKQ2BXGAS --network testnet -o door.wasm
gh attestation verify door.wasm -R Dakshhhhh-ops/firebreak
```

On 27 December 2026 it passed for the five contracts of that day, with version 2 of the lock, as files. It also passed for the lock and the switch as fetched from the test network. With one byte added to the lock's file it failed. On 28 December the same two things held for the lock with [the new rule](WORST-PRICE.md#build-it), as fetched from the test network. It was signed on our branch `worst-price`, so the line below about the main branch doesn't fit it yet. To accept only a build of the main branch by [this one workflow](../.github/workflows/same-code.yml), add `--source-ref refs/heads/main --signer-workflow Dakshhhhh-ops/firebreak/.github/workflows/same-code.yml`.

The statement says where the bytes come from. It doesn't say that the code is good. Of the explorers, only Stellar Lab marks one of our contracts, lock v3, and only its build. The usual way asks for the name of this repository inside the file ([SEP-55](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0055.md), a draft). Lock v3 is the first of our files that has it, `source_repo=github:Dakshhhhh-ops/firebreak`. What the two explorers showed for it on 29 December 2026:

- **Stellar Lab**, [the contract on testnet](https://lab.stellar.org/smart-contracts/contract-explorer?$=network$id=testnet&label=Testnet&horizonUrl=https:////horizon-testnet.stellar.org&rpcUrl=https:////soroban-testnet.stellar.org&passphrase=Test%20SDF%20Network%20/;%20September%202015;&smartContracts$explorer$contractId=CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z;;): "Verified Build", since main's [run 52547412882](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52547412882) on 29 December 2026 signed lock v3's file alone; before that it showed "Unverified Build", because [its code](https://github.com/stellar/laboratory/blob/main/src/helpers/getBuildVerification.ts) compares only the first file of a signed list, and ours listed 11 files, the earlier lock's first. Lab says the mark "confirms build provenance, not source code correctness or safety", and it shows "Unverified Source Code" beside it.
- **stellar.expert**: it takes match requests only from GitHub's machines, so [explorer-source.yml](../.github/workflows/explorer-source.yml) sent one for [run 52482353253](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52482353253), job `linux`, and the answer was `{"ok":1}` ([run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52513516211)). With the repository written as `Dakshhhhh-ops/firebreak` instead of its full address it answered "Invalid workflow validation request". [same-code.yml](../.github/workflows/same-code.yml) now sends the same request from the job that built the file, after the bytes matched, and got `{"ok":1}` too ([run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52518666724)). Its [API for the contract](https://api.stellar.expert/explorer/testnet/contract/CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z) showed no validation by 12:51 UTC, and its contract page shows no source code. So: not seen.

## Review of the 173 outstanding findings

The 214 above are counted on today's code; the 173 here were counted on 28 December 2026, when we reviewed them. **These findings are about code that is on the test network, 32 of them about the lock itself.** They come from five outside tools that looked for known kinds of mistakes on 28 December 2026. None is about the optional protections that were never deployed: those came into the repository after this scan and have left it again.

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

We found no fault in the deployed contracts among them. That is our own reading, and nobody outside has confirmed it. The worst-price rule is not in this review: it is in the lock of 28 December 2026 (`3e0ff529…`, earlier lock, still running) and in the current lock, v3 (`5b65c0b3…`). What the tools say about it, line by line and with our answers, is in the sections above.

The baseline is [3c01757](https://github.com/Dakshhhhh-ops/firebreak/tree/3c017572a6e205e64e790db8328dcbbc7f8d475a). Its [scanner run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52271063366) matters. The older run linked in [the original register](#what-tools-made-by-others-say-about-our-code) lacks the depositors script finding. This is an internal review of that baseline. The changed sources still need fresh analysis and independent sign-off.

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

### Repeat the review

Download the scout and codeql artifacts from the linked run. From the repository root in Bash, with the extracted directories under `target/review-52271063366`, run

```sh
node scripts/outside-checks.ts Scout target/review-52271063366/scout/*.json
node scripts/outside-checks.ts CodeQL target/review-52271063366/codeql/*.sarif
node --test scripts/update-json.test.ts
node scripts/mutants/run.ts --check
node scripts/outside-checks.ts read
```

The last command is a release gate. It must report drift until a fresh scanner run has covered the modified lock. Compare changed locations even when rule totals match. Update the original register and hashes only after reviewing that run. The mutation command checks that edits still apply. It does not execute the mutation suite.
