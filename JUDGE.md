# Judge guide

Firebreak is a lock for lending pools on Blend. It checks the price before the pool pays out a loan. It runs on Stellar's test network, unaudited, and no pool uses it.

**The proof.** At one false price, somebody in debt asked two equal pools for 150 XLM of the collateral back:

| | Explorer | Horizon |
|---|---|---|
| Without the lock | [150 XLM left the pool](https://stellar.expert/explorer/testnet/tx/d2ffbb8648e9aee213a79b497207b9158e1deb7d4441029e7ab1ea3d7d1e3e7f) | [the transfer](https://horizon-testnet.stellar.org/transactions/d2ffbb8648e9aee213a79b497207b9158e1deb7d4441029e7ab1ea3d7d1e3e7f/operations) |
| With the lock | [the transaction failed](https://stellar.expert/explorer/testnet/tx/6f556037da728ce007a51d72c52773219b66f9b67709472d73e41c8177ea5dcd) | [`"successful": false`](https://horizon-testnet.stellar.org/transactions/6f556037da728ce007a51d72c52773219b66f9b67709472d73e41c8177ea5dcd) |

The second request went straight at the pool, where every such request fails. The only way in is the lock, and it [refused the same request](https://stellar.expert/explorer/testnet/tx/fefcc33679e9be5378f3b12c7b7edd9d9a0d03a8d1b8da0875e92273fcb53e23) because of the price. The explorer calls that one "successful", because the lock answered instead of failing. No money moved.

<!-- film: this line becomes "Watch the film" with its link and its length, 2:16. Then "At 0:20 one pool pays and the one with our lock refuses", linked to second 20 -->

## Three minutes in your browser

No wallet and no install. Pools, prices and money in the first two steps are ours.

| | Do this | What you see |
|---|---|---|
| 1 | Open [the lock's page](https://firebreak-stellar.vercel.app/#/door) and press "Try to rob both pools". A minute | The pool with Firebreak pays your honest loan of $10. Then you write a false price that both pools read, and ask each for $1,000. The pool without Firebreak pays, the other refuses |
| 2 | Open [the proof page](https://firebreak-stellar.vercel.app/#/proof) and press "Check all 17 claims now". Half a minute | "17 passed, 0 failed". Your browser asks Stellar's servers, not us, and checks a refusal against the ledger's hash |
| 3 | Open [Fixed v2.1](https://firebreak-stellar.vercel.app/#/check/CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO), a real pool. 10 to 20 seconds | "Our lock fits this pool, with a small contract in between", and what it would not check there. Its owners haven't agreed to anything |

Everybody shares the test pools, so a page may wait. If one stops, press again. If no page loads, [this picture](docs/img/dry-run.gif) works offline.

## Where it loses

- With both of its price sources false, the lock paid $9,857 for collateral worth $162 ([transaction](https://stellar.expert/explorer/testnet/tx/55112faef1d4f6d0ba111ab5fe905a880d3ea5e3c44a87d7572d05d437efd873)).
- At a pool built like the two that lend today, somebody in debt [took collateral out](https://stellar.expert/explorer/testnet/tx/22afc3a18155221133a864e61d705b907412e2a27cdd862a523af6aab3554588) at a false price. There the lock checks new loans only.
- Its ceiling, how much may leave in an hour, stops honest people too. Anybody can use it up.

[What the lock can't do](README.md#what-it-cant-do) · [Every way we know to beat it](docs/HOW-TO-BEAT-FIREBREAK.md)

## The four criteria

**Working product**

- A program attacks two such pools [about every five minutes](docs/ATTACK-LOG.md), in public.
- One command opens a pool of your own with the lock.
- A copy of Blend's own web app borrows through the lock, with [our library](packages/adapter/README.md) and 8 added lines.

**Innovation**

- An open Blend pool has [no place to add an outside check](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/submit.rs) to its loans. The lock makes one out of a setting that the pool already has. [How](docs/DOOR.md#how-it-works)
- The closest thing here is [Price Guard](https://github.com/Plutoski/price-guard), another entry: a feed that takes the majority of three sources. A pool has to choose its feed [when it opens](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/config.rs). We read it, but didn't run it.
- In [our simulation](docs/WHY-NOT-A-FEED.md#with-three-sources) such a feed was better for honest people while one source was wrong. With two wrong, the pool with the lock lost less.

**Market fit**

- `node scripts/february-repaid.ts` adds up the 514 payments that made up the losses of 430 accounts after February. They came [from outside the pool](docs/WHO-NEEDS-IT.md#how-february-ended).
- `node eval/real-loans/recompute.ts` judges 912 real loans. The price check would have passed 874. The other 38 it could not judge, and the lock would refuse those.
- Nobody has asked for the lock. The next pool that opens could start with it, and we tell the owners of Fixed v2.1 to wait for an audit. [Pool by pool](docs/WHO-NEEDS-IT.md)

**Code quality**

- [The lock](contracts/firebreak-door/src/lib.rs) and [its helper](contracts/firebreak-switch/src/lib.rs) are [tested](contracts/firebreak-door/src/test) on Blend's own pool code. The tests catch [all 61 mistakes](scripts/mutants/README.md) we planted.
- GitHub [builds and signs the contracts](docs/OUTSIDE-CHECKS.md#check-that-the-contracts-were-built-from-this-code).
- [Open risks](SECURITY.md) · [Every claim with its source](CLAIMS.md)

## In a terminal

You need Git and Node 22.18 or newer, on Windows also Git Bash.

```sh
git clone https://github.com/Dakshhhhh-ops/firebreak && cd firebreak
npm ci --prefix packages/sdk
```

| Command | What you see | Time |
|---|---|---|
| `bash scripts/try-door.sh` | Five attacks on two equal pools, every answer linked | 1 to 2 minutes |
| `node scripts/new-pool.ts`, then `node scripts/new-pool.ts attack` | A Blend pool of your own with the lock, in 42 transactions, and the four loans that it or Blend refuses | About 5 minutes, then 1 to 2 |
| `bash scripts/verify.sh` | Our records against the network: `1653 ok, 0 failed, 1 recorded but not checked` | About a minute |

[Seven more commands](docs/VERIFICATION.md#more-commands)

We are not the other Stellar project called Firebreak. The site also has an older [emergency stop](https://firebreak-stellar.vercel.app/#/live), which ends new loans after a bad price. A prepared attacker [can be faster](docs/RACE.md).
