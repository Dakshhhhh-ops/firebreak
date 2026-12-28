# Judge guide

Firebreak checks the price before a lending pool on Blend pays out a loan. It runs on Stellar's test network, nobody outside has audited it, and no pool uses it. **The lock** checks every new loan. The older **emergency stop** ends new loans after a bad price. We are not the other Stellar project called Firebreak.

<!-- film: this line becomes "Watch the film" with its link -->

## Three minutes in your browser

No wallet and no install. Pools, prices and money in the first three steps are ours.

| | Do this | What you see |
|---|---|---|
| 1 | Open [the lock's page](https://firebreak-stellar.vercel.app/#/door) and press "Try to rob both pools". A minute | The pool with Firebreak pays your honest loan of $10. Then you write a false price that both pools read, and ask each for $1,000. The pool without Firebreak pays, the other refuses |
| 2 | Open [the live page](https://firebreak-stellar.vercel.app/#/live) and press "Use a throwaway test key and run every step". A minute | The emergency stop: a fake price makes a loan of 5,000 sUSD possible. The page sends the stop, and the same loan is refused. The stop goes out before the loan, so this is no race |
| 3 | Open [the proof page](https://firebreak-stellar.vercel.app/#/proof) and press "Check all 17 claims now". Half a minute | "17 passed, 0 failed". Your browser asks Stellar's servers, not us |
| 4 | Open [Fixed v2.1](https://firebreak-stellar.vercel.app/#/check/CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO), a real pool. 10 to 20 seconds | "Our lock fits this pool, with a small contract in between", and what it would not check there. That is about code and rights. Its owners haven't agreed to anything |

Everybody shares the test pools, so a page may wait. If one stops, press again. If no page loads, [this picture](docs/img/dry-run.gif) works offline.

**"Refused", but an explorer says "successful"?** The lock doesn't fail, it answers "refused", and no money moves. The third step checks that answer, for the loan of $9,857, against the ledger's hash, even after public servers drop it. Straight at the pool, without the lock, the same loan [failed](https://stellar.expert/explorer/testnet/tx/695e7c916a402ea20d3a033928b98291796e2ae254c30205103e2b46f6897daa).

On 28 December, 08:36 UTC, ten simulated visitors finished every step. They are browser programs on Linux, run by us, not real phones. Two rounds passed by our own rules, [the six before did not](scripts/ten-visitors/README.md).

## Where it loses

- With both of its price sources false, the lock paid $9,857 for collateral worth $162 ([transaction](https://stellar.expert/explorer/testnet/tx/55112faef1d4f6d0ba111ab5fe905a880d3ea5e3c44a87d7572d05d437efd873)).
- At a pool built like the two that lend today, somebody in debt [took collateral out](https://stellar.expert/explorer/testnet/tx/22afc3a18155221133a864e61d705b907412e2a27cdd862a523af6aab3554588) at a false price. There the lock checks new loans only.
- Its ceiling, how much may leave in an hour, stops honest people too. Anybody can use it up.
- The emergency stop lost 26 of 40 races against a prepared attacker.

[What the lock can't do](README.md#what-it-cant-do) · [Every way we know to beat both](docs/HOW-TO-BEAT-FIREBREAK.md)

## The four criteria

**Working product**

- At one false price a loan of $9,857 was [paid](https://stellar.expert/explorer/testnet/tx/e57a6a0de818134a61cf9461459e6d64036d441f9ee1ca487d1d26c950a4b403) without the lock and [refused](https://stellar.expert/explorer/testnet/tx/0044d3a6eaa2a97571fea3c5c56b501686b94031ab69486d3e5bde2b57413285) with it.
- A program attacks two such pools [about every five minutes](docs/ATTACK-LOG.md), in public.
- One command opens a pool of your own with the lock.
- Apps have to change. With [our library of 193 lines](packages/adapter/README.md) a copy of Blend's own web app needed 8 added lines. It isn't on npm, nobody at Blend asked for it or reviewed it, and it doesn't help contracts that borrow, or the two pools that lend today.

**Innovation**

- Blend's own setting becomes a lock, so check and loan are one transaction. The pool's code stays as it is. [How](docs/DOOR.md#how-it-works)
- The closest thing here is [Price Guard](https://github.com/Plutoski/price-guard), another entry: a feed that takes the majority of three sources. We read it, but didn't run it.
- In [our simulation](docs/WHY-NOT-A-FEED.md#with-three-sources) such a feed was better for honest people while one source was wrong. With two wrong, the pool with the lock lost less: $1.34M in two hours instead of $11.46M.
- An open pool [can't change its feed](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/config.rs). [How others solve it](docs/DETAILS.md#how-this-compares)

**Market fit**

- It is for people who lend through Blend. In the two pools that lend today, 102 accounts have deposits of more than $1, and one holds 73% of the deposits in the larger pool. Accounts aren't people: 13 of them are contracts, and one vault can stand for many.
- After February the losses of 430 accounts were made up [from outside the pool](docs/WHO-NEEDS-IT.md#how-february-ended), half of them below $253. At most 63 of the 430 [lend again](eval/lenders/README.md), and 132 have any deposit in such a pool today. We don't know why.
- About every hour a program runs our price check on [each new loan at those two pools](https://firebreak-stellar.vercel.app/#/door/real-loans). They were made without the lock. Try it: `node eval/real-loans/live.ts --hours 168`.
- Nobody has asked for the lock. A better price feed [comes first](docs/WHY-NOT-A-FEED.md), and we tell the owners of Fixed v2.1 to wait for an audit. [Pool by pool](docs/WHO-NEEDS-IT.md)

**Code quality**

- [The lock](contracts/firebreak-door/src/lib.rs), [its helper](contracts/firebreak-switch/src/lib.rs) for open pools, and their [tests](contracts/firebreak-door/src/test) on Blend's own pool code. The tests catch [all 61 mistakes](scripts/mutants/README.md) we planted.
- We ran the price rule with [98 settings](eval/settings/README.md) on data we knew. All refuse February, and 53 did better than ours there. That is no new evidence.
- GitHub [builds and signs the contracts](docs/OUTSIDE-CHECKS.md#check-that-the-contracts-were-built-from-this-code). [Open risks](SECURITY.md) · [every claim with its source](CLAIMS.md)

## In a terminal

You need Git and Node 22.18 or newer, on Windows also Git Bash.

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
npm ci --prefix packages/sdk
```

| Command | What you see | Time |
|---|---|---|
| `bash scripts/try-door.sh` | Five attacks on two equal pools, every answer linked | 1 to 2 minutes |
| `node scripts/new-pool.ts`, then `node scripts/new-pool.ts attack` | A Blend pool of your own with the lock, in 39 transactions, and five attacks on it | About 5 minutes, then 1 to 2 |
| `bash scripts/verify.sh` | Our records against the network: `1643 ok, 0 failed, 1 recorded but not checked` | About a minute |

[Seven more commands](docs/VERIFICATION.md#more-commands)
