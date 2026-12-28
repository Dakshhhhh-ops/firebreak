# Who reads a price feed on Stellar

**On 28 December 2026 we found 116 contracts on Stellar's main network, with 63 different codes, that rely on a price feed and are awake. 41 were used in the last 7 days, 33 hold more than $1, and 89 get their prices from one company only.** 25 were both used and hold money, and 19 of those have one company behind their prices. It is a small and young market: at least 67 of the 116 were created since 1 November 2026.

| Kind | Contracts | Different codes | Used in the 7 days | Prices of one company only | One feed contract only |
|---|---:|---:|---:|---:|---:|
| lending pool | 42 | 17 | 18 | 21 | 19 |
| synthetic asset | 2 | 2 | 0 | 0 | 0 |
| vault | 19 | 15 | 7 | 16 | 14 |
| exchange | 19 | 10 | 7 | 18 | 17 |
| bets and futures | 3 | 3 | 2 | 3 | 3 |
| token sale | 3 | 3 | 1 | 3 | 1 |
| other | 27 | 12 | 5 | 27 | 26 |
| unknown | 1 | 1 | 1 | 1 | 1 |
| **All** | 116 | 63 | 41 | 89 | 81 |
| Adapters, counted apart | 62 | 40 | 25 | 38 | 32 |

An adapter only passes a price on. Another 94 contracts are asleep: nobody paid for their place on the ledger, so nobody can call them until somebody restores them.

## What it means, and what it doesn't

- **A wrong price isn't only a problem of lending pools.** 74 of the 116 are something else, such as vaults, exchanges, futures or token sales.
- **None of them is a customer.** None of them asked us. A contract isn't a project either: four of the codes run on 7 contracts each.
- **One company isn't a mistake.** Many have limits of their own. Words such as `deviation`, `tolerance` or `circuit` stand in the code of 87, or of an adapter they use. Names prove nothing, though.
- **Our lock as it is fits pools on Blend's or BLNT's code,** and nobody else.
- **Our price rule fits more.** Any contract can ask it with one call, `check`, before it uses a price. [In a test, a toy contract that is no pool](../experiments/firebreak-native/tests/not_a_pool.rs) does that, and refuses at 100 times the price and when the feed is silent. A vault, an exchange or a token sale could do the same, if its own code makes the call, it runs its own copy of the rule, and its main price comes from a feed like Reflector's. 72 of the 116 read Reflector. We know of no project that does this today.

## How we counted

[The rules](../packages/census/readers/RULES.md) were public before we counted, and later changes are listed there. A contract counts if it stores the address of one of [47 feeds](../packages/census/readers/feeds.json) or of an adapter, and its code has the name of a price request. It also counts if it made such a request in the 7 days. We read the network's state files and all 42,824,425 calls of that week.

- **False hits:** none among 20 drawn by chance. 10 asked for a price that week or in a simulated call. For the rest we have [less proof](../packages/census/readers/RULES.md#the-check-by-hand).
- **Misses:** of 27 contracts that asked for a price that week, the search by address missed one. In the first round it had missed 13 of 34, so we widened the rules. A contract that gets the address with each request and was quiet that week stays invisible.
- **Known readers:** 14 of the 15 pools of [our census](WHO-NEEDS-IT.md) are found. The 15th works its price out from a date and reads no feed.
- **Not counted:** 32 awake contracts whose price comes from no feed on our list, such as a project's own, and 18 that store a feed's address but show no request. 18 of the 116 hold only tokens without a price at Reflector, so more than 33 may hold money.

In `packages/census`, `npm ci` and `npm run readers` count [the saved list](../packages/census/readers/results.json) again in a second. This reads everything again, about 30 GB:

```sh
node --max-old-space-size=12000 src/readers-scan.ts out/readers
npm run readers -- make out/readers/scan.json
```
