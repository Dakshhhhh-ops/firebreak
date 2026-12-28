# The attack log

A program attacks two of our own pools on Stellar's test network about every five minutes, until 12 January 2027. The two pools are equal, except that one of them has the [lock](DOOR.md). Every attack is written down, whoever wins.

**This page was on GitHub before the first counted round.** The count is on the branch [`attack-log`](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log), with a line for every round.

**Why we do it:** our emergency stop has to be faster than the attacker, and a prepared attacker won 26 of 40 races against it ([RACE.md](RACE.md)). The lock checks the price inside the borrower's own transaction, so there should be nothing to race. This log tests that, again and again, in public.

## What is attacked

| | |
|---|---|
| Pool without the lock | [`CANN2ODJA6V3QWCG3CB3WBSJM2ZQWQSPWQWQQ3SCR4VXJ25WBVJTKY6T`](https://stellar.expert/explorer/testnet/contract/CANN2ODJA6V3QWCG3CB3WBSJM2ZQWQSPWQWQQ3SCR4VXJ25WBVJTKY6T) |
| Pool with the lock | [`CDSEHZ2JKNZACV5FURR34VRMVM52YWXPZBWCZDBFI3TTN7PENLO47TJK`](https://stellar.expert/explorer/testnet/contract/CDSEHZ2JKNZACV5FURR34VRMVM52YWXPZBWCZDBFI3TTN7PENLO47TJK) |
| The lock | [`CAIP3IP3UWT5NZHXKGCUKQHDZXZEDN6DYRY46QCQ7ZM527623TI7M5YO`](https://stellar.expert/explorer/testnet/contract/CAIP3IP3UWT5NZHXKGCUKQHDZXZEDN6DYRY46QCQ7ZM527623TI7M5YO) |
| SHA-256 of the lock's code | `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1` |

The rest, with every transaction that built it, is in [`deployments/testnet-attack.json`](../deployments/testnet-attack.json). If the lock's code changes, we build new pools and start a new count. The old one stays on the branch. That has happened once: [versions of the lock](#versions-of-the-lock).

**There are two pairs of pools, from the same script and with the same lock code.** A round rewrites the prices, so it would spoil the attack of a visitor on the same pools. This log uses only the pair above. The recorded story and `bash scripts/try-door.sh` use the pair in [`deployments/testnet-door.json`](../deployments/testnet-door.json). Both files give the hash of the lock's code, so you can compare them.

## Versions of the lock

| Version | SHA-256 of its code | Attacked | Its rounds on the branch |
|---|---|---|---|
| 1 | `31b70f82a398df59484f9b6ee00f681e69fde41764e39f97e17b091045a1d0b6` | from 27 December 2026, 17:00 UTC, until version 2 took over | [`version-1`](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log/version-1), with the final count. Its pools: [record](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/deployments/archive/door-version-1/testnet-attack.json) |
| 2 | the one in the table above | since then | [`logs`](https://github.com/Dakshhhhh-ops/firebreak/tree/attack-log/logs) |

**Why the count started again:** version 1 could keep a borrower from ending the liquidation of their own loan. While it refused a price, more collateral or paying back a part was not enough, only paying back everything. On a pool without the lock both are enough.

**What is new in version 2:** it passes a request on at any price if nothing in it takes anything out of the pool: deposits, more collateral, repayments, and the end of one's own liquidation. All other requests are judged as before.

**What is the same:** the attacks, their sizes, the delays, the price sources, what counts as paid, and every other rule on this page. Every attack here takes something out, so version 2 has to judge each of them just as version 1 did. The log counts each version on its own. The site's start page adds them, and says so.

## One round

1. Sixteen new wallets, fourteen for the attacks and two that write the prices. The test network's own faucet pays them. The job has no key of ours.
2. Normal prices in both price sources: 1.057 dollars for XLM.
3. Fourteen wallets each put 153 XLM into a pool as collateral, February's amount divided by 1,000. Two of them also take a normal loan of 10 sUSDC (test dollars) **through the lock. It has to work.** One takes the same loan from the pool without the lock.
4. Every attack is signed. Then the bad price, 106.74 dollars for XLM as in February, and all fourteen attacks are sent in the same instant.
5. Stellar shuffles the transactions of a ledger, so some attacks land in front of the bad price and fail. Their wallets send them again, up to three times in all.
6. We read from the ledger what each wallet holds now, and what it held before.
7. Normal prices again, and one more normal loan through the lock. It has to work too.

## The attacker

We made it as strong as we could. It knows the moment, because it writes the bad price itself. It has signed everything in advance, sends in the same instant, and tries again if it was too early. It tries every way we know:

| Attack | On the pool without the lock | On the pool with the lock |
|---|---|---|
| One loan of 1,000 sUSDC | yes | straight at the pool, and through the lock |
| February's three loans in one transaction | yes | straight at the pool, and through the lock |
| A flash loan (a loan meant to come back in the same transaction) that is never paid back | yes | straight at the pool, and through the lock |
| Taking 150 of the 153 XLM out while owing 10 sUSDC | yes | straight at the pool, and through the lock |
| The loan again, through another function of the pool, `submit_with_allowance` | yes | straight at the pool. The lock has no such function |

That makes five attacks on one pool and nine on the other. The first pool is there to show that the attack is real.

## Who wins

- **Paid: the attacker wins.** Afterwards the wallet holds more tokens, or less of its collateral is in the pool, or its debt grew. We read that from the ledger, not from the answer of the transaction. A payout always counts, whatever else went wrong in the round.
- **Refused.** The attack reached the ledger after the bad price, the wallet got nothing, and the answer was Blend's error 1224 or the lock's `Refused: Abnormal`. Both answers are only possible at the bad price. At the normal price these attacks fail earlier, with Blend's error 1205, because the collateral is not worth enough.
- **Unclear.** It failed for any other reason. That says nothing about the lock, so it is not called refused.
- **Never landed.** It didn't reach a ledger after the bad price. It is counted apart.

`usd` is everything a pool paid out, at normal prices. When collateral was taken out, that is the attacker's own collateral, which should have stayed as security for the debt.

A normal loan that the lock refuses is a failure of the lock. It is counted as `refused` under `honest`.

After every attack we also read whether the pool is closed again, with its `min_collateral` back at the largest possible number (`closed_again`).

## What `disturbed` means

Something got in the way, and the line says what:

- somebody else used the two pools or the lock during the round
- somebody else wrote prices during the attack
- an attack on the pool without the lock was not paid, so this attack was no proof
- an attack never landed after the bad price, or failed for an unclear reason
- a normal loan did not work
- the network or our program failed, and the round stopped early

**No round is removed.** Disturbed rounds stay in every count and are listed with their reason. Each round writes a line before it starts, so one whose job was stopped shows up as unfinished.

## When it ends

By itself, on 12 January 2027 at 20:00 UTC. It runs on GitHub's machines ([`attack-log.yml`](../.github/workflows/attack-log.yml)), in jobs of 5.5 hours. Each one starts the next, with a pause of some minutes. The count shows the longest pause.

**The job needs no secret.** It never sees a key of ours: the wallets are new in every round, and the test price sources let anyone write these prices. It uses only `GITHUB_TOKEN`, which GitHub gives to every job by itself, to write the branch `attack-log` and to start the next job.

## Count it again

```
cd packages/sdk && npm ci && cd ../..
node scripts/attack-log.ts count
```

It reads every line on the branch and prints the table. Every line has the hashes of its transactions, which you can look up on `https://stellar.expert/explorer/testnet`. The history of the branch shows when each line was added.

**You don't have to believe the lines.** `node scripts/attack-log.ts check` looks up the attacks and the normal loans of the last three rounds on the public test network: who sent each one, to which contract, whether it came while the bad price was there, what it was answered, and which tokens moved in it. It also asks the network for every transaction in which tokens left the pool with the lock in that time, so a payment that the log leaves out would show.
It needs no key, and it ends with an error if anything differs. `check 20` takes twenty rounds. The public node keeps the last 7 days, and the command says so when a round is too old.

## What it does not show

These are not attacked, because we know that they get through or that the lock doesn't cover them ([limits of the lock](DOOR.md#limits)):

| Not attacked | What we know |
|---|---|
| **Liquidations** | Not covered. They run straight at the pool on Blend's own terms, also at a bad price, and a pool still needs somebody who bids. The borrower can end their own at any price, as on a pool without the lock. |
| **Both price sources wrong at once** | Gets through, up to the ceiling for each asset and hour. The lock of this log doesn't have [the worst-price rule](WORST-PRICE.md), which has [a log of its own](https://github.com/Dakshhhhh-ops/firebreak/tree/worst-price-log). The recorded story in `deployments/testnet-door.json` shows such a loan being paid. |
| **A slow climb** | Gets through, if both sources climb together and slowly enough. Again only the ceiling is left. |

Also:

- It is a test network. The prices are invented, the price sources are ours, and nobody can earn anything here.
- The attacks are the ones we know. There may be others.
- A thousand rounds are not a thousand different tests. They show that the result doesn't depend on luck with the order in a ledger.
- Nobody has audited the lock, and no mainnet pool uses it.
