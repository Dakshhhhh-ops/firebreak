# Price sources: independence, failures and mistakes

This page points to where each question is answered, with the data and the command that computes the answer again. **The limits first:** it covers the test network and recorded mainnet data only, read-only. Nobody outside the project has checked it.

## Which second sources, and how independent

The lock lends only if a second source agrees with the feed the pool reads. For XLM, USDC and EURC we use **RedStone and Chainlink**: they have different operators, contracts and signers from the pools' Reflector feed ([who can change each](../eval/second-sources/README.md#the-two-sources)). We rejected Reflector's own feed of Stellar's exchange as a second source, because the same operators run it.

What we could not rule out: **all three most likely read the same large exchanges.** A false price there could reach the feed and both sources at once. Then only the lock's hourly ceiling limits the loss ([every weak point](../eval/second-sources/README.md#what-is-weak-about-it)).

## What each failure does

| Case | What the lock does | Where it is shown |
|---|---|---|
| A source falls silent or is too old | Refuses loans that need that source. Loans the other source can judge still go through | [the cost table](../eval/second-sources/README.md#what-each-choice-costs), [the vault on real feeds](ANY-APP.md#on-a-copy-of-the-real-feeds) |
| One source is false, the other right | Refuses | [the vault on real feeds](ANY-APP.md#on-a-copy-of-the-real-feeds), testnet transactions in [CLAIMS](../CLAIMS.md) |
| A false price climbs slowly | Refuses | [both tests](../eval/second-sources/README.md#a-feed-that-climbs-and-two-that-climb-together) |
| The feed and one second source lie together | **Lends,** up to the hourly ceiling | [the test](../eval/second-sources/README.md#a-feed-that-climbs-and-two-that-climb-together) and [what still gets through](../eval/second-sources/README.md#what-still-gets-through): the attack it can't stop |
| Repaying, and withdrawing with no debt | Works in every case, with no price needed | [the cost table](../eval/second-sources/README.md#what-each-choice-costs) |

## False alarms and missed attacks

- **False alarms on real loans:** the [real requests](../eval/second-sources/README.md#the-real-loans) of the two pools that lend today, with RedStone, Chainlink or both: 0 refused ([`verdicts.csv`](../eval/second-sources/verdicts.csv)). Over every round since February, the loan rule refused an honest price in a small share of rounds ([the replay](MAINNET-REPLAY.md)).
- **Missed attacks:** how far a false price may go before it passes, and from which false price an attack pays, per asset and pair: [what still gets through](../eval/second-sources/README.md#what-still-gets-through), and `wrong_prices` in [results.json](../eval/second-sources/results.json).

## EURC

RedStone writes a new EURC price only after the price moves by a tenth of a percent, or after 12 hours. So a rule that wants a second price at most ten minutes old refuses everyone who uses EURC, as our sample vault showed. **The lock's EURC policy is made for that source:** RedStone's price counts for 13 hours and Chainlink's for 25, and the feed may move at most a few percent from its own median and from them ([the numbers](../eval/second-sources/README.md#the-numbers-we-propose), [the whole policy](../eval/second-sources/policies.json)). The cost: if an EURC source breaks, the lock notices only after 13 hours.

## Run it again

```sh
node eval/second-sources/recompute.ts   # offline, Node 22.18 or newer, about 15 seconds; writes results.json and verdicts.csv
```
