# Second price sources for XLM, USDC and EURC

**[The price door](DOOR.md) lends only if a second price source agrees with the feed that the pool reads. For XLM, USDC and EURC we found two on Stellar's main network that it can read as they are: RedStone and Chainlink.** With either of them it would have allowed all 910 real requests that Fixed v2.1 and BLNT Fixed had from 17 to 27 December 2026 ([how we counted](../eval/second-sources/README.md)).

This page is for somebody who runs a pool with these three assets. Those two pools have no others, and they are [the only ones on Blend and its forks that lend today](../packages/census/demand/demand-2026-12-28.md).

**The door alone can't go in there,** because their admin can only set the status (read at ledger 66,221,967, 27 December 2026, 19:55 UTC). [With a small contract in between](DOOR.md#a-pool-whose-admin-can-only-set-the-status) it can, for new loans. And nobody asked us for this page. The pools, RedStone and Chainlink had no part in it.

## The two sources

| | RedStone | Chainlink |
|---|---|---|
| Contract | `CBMGLKUQZVSAIL5CPDDAWSUY7MAKXISHMOZEVLMBUWBMFGHRJSR4WYRF` | `CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ` |
| Named by | [Stellar's list of price sources](https://developers.stellar.org/docs/data/oracles/oracle-providers) | [Chainlink's page for Stellar](https://docs.chain.link/data-feeds/stellar) |
| Source type in the policy | `Sep40`, asset `Stellar` with the token's address | `Chainlink`, with the feed's id: XLM `017be2f55a000332`, USDC `01a80ff216000332`, EURC `01962615c3000332`, each filled up with zeros to 32 bytes |
| Writes a new price | XLM when it moved 0.2% or after 10 minutes, USDC 0.1% or 5 minutes, EURC 0.1% or 12 hours ([its settings](https://github.com/redstone-finance/redstone-oracles-monorepo/blob/d0b31b658420e290fc4c0e5627dd1897a998a9ca/packages/relayer-remote-config/main/relayer-manifests-non-evm/stellarSep40.json)) | When it moved 0.5%, or after a day |
| Longest silence since 10 November | XLM 11 minutes, USDC 6 minutes, EURC 12 hours | XLM 6.3 hours, USDC 24 hours, EURC 24 hours |
| Furthest from the pools' feed since 22 September | XLM 4.544%, USDC 0.241%, EURC 1.592% | XLM 2.959%, USDC 0.244%, EURC 1.764% |
| Who can change its code | 3 of 5 signatures, at once | 4 of 15 signatures, after 5 minutes. Or 4 of 8 plus 1 of 7 others, at once |
| Terms of use | We found none for reading the contract | [Yes](https://docs.chain.link/data-feeds/selecting-data-feeds). Read them before you use it |

We read the signatures on 27 December 2026: RedStone's at ledger 66,221,799 (19:41 UTC), Chainlink's at 66,221,426 to 66,221,428 (19:10 UTC).

Reflector's feed of Stellar's own exchange (`CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M`) is no good second source here. The operators are the same as those of the pools' own feed. And for USDC it always answers exactly 1, because it counts everything in USDC. `python eval/second-sources/fetch.py usdc` shows both, its unit and its last 20 answers (read at ledger 66,222,544, 27 December 2026, 20:43 UTC).

## The numbers we propose

| | XLM | USDC | EURC |
|---|---|---|---|
| The second price may differ from the feed by | 6.9% | 2.88% | 2.88% |
| The feed may jump from its own median by | The second price decides | 3% | 3% |
| RedStone's price counts for | 30 minutes | 30 minutes | 13 hours |
| Chainlink's price counts for | 6 hours | 25 hours | 25 hours |

[`policies.json`](../eval/second-sources/policies.json) has the whole policies, as the engine's `set_policy` takes them. Take both sources for each asset. The door's ceiling per hour isn't in there, because only the owner can choose that.

- **XLM really jumps.** In 13 months the pools' feed had it [up to 9.9% from its median](../eval/fixed-v2.1-example.md#results-on-the-recorded-rounds), and we found no wrong price among them. A limit on jumps would have stopped honest people in those moments. So for XLM the second price alone decides (`require_ref` on).
- **USDC and EURC hardly move, and these pools count them at 95%,** as collateral and as debt. So two prices that are wrong together pay for an attack from 10.8% on. With XLM's 6.9% for each of the two that would be possible, with 2.88% it isn't.
- **Chainlink's price of XLM should not count for a whole day.** In May 2026 XLM moved by 33% within 25 hours. If Chainlink had stood still then, and somebody had moved the feed as well, an attack could have paid. With 6 hours we found no such moment in 13 months ([the numbers](../eval/second-sources/README.md#what-still-gets-through)).

## What each choice costs

| | If the source falls silent | Whoever wants to cheat |
|---|---|---|
| RedStone alone | After 30 minutes nobody in debt can borrow or take collateral out, for EURC after 13 hours | Has to make the feed and RedStone wrong |
| Chainlink alone | The same after 6 hours for XLM and 25 for the others. For XLM this happened 0.6% of the time in three months, because the price hardly moved | Has to make the feed and Chainlink wrong |
| Both, as we propose | The other one keeps the door open | Can choose the weaker one, because one that agrees is enough |

Paying back, and leaving without a debt, works in every case.

For a borrower the second source costs little. In our test a loan with three assets took 48 million instructions with one source for each and 54 million with both. A transaction may use 400 million. One reading costs about 0.001 XLM at RedStone. At Chainlink it was 0.004 to 0.025 XLM, because its contract prolongs its own storage each time (simulated on the main network at ledger 66,221,920, 27 December 2026, 19:51 UTC).

## What is weak about it

- **If the feed and one second source are wrong together, the door lends.** In our test both climb by 10% a round, the most that Reflector lets a price move since 22 December 2026, by its public code. We don't know if that limit is on at every feed. The door then paid a loan worth more than its collateral from the fourth round on. After that only its ceiling per hour is left, and two hours later the same amount goes out again. If the feed climbs alone, the door refused all 69 rounds, and the same pool without it paid from the fourth round on, after 20 minutes ([both tests](../eval/second-sources/README.md#a-feed-that-climbs-and-two-that-climb-together)).
- **RedStone's prices are this fresh only since 9 November 2026.** Before that it wrote USDC only when the price moved, or after 12 hours. With RedStone alone and these numbers, loans with USDC would have been closed at 13,159 of 27,619 rounds since 22 September. It changed one setting, and it can change it again without asking anybody. That is another reason to take both sources. Even with both, XLM had no second price at 39 rounds, the last on 1 November.
- **All three most likely read the same large exchanges.** That is our guess, we could not check it. A false price there could reach the feed and both sources. Then only the door's ceiling is left.
- **These are prices of USDC and EURC in general, not of the tokens on Stellar.** If only Stellar's USDC lost its value, none of the three would show it.
- **An old price may be the last one of a source that broke.** For EURC you would only know after 13 hours, with Chainlink alone after 25.
- **You trust more people.** Whoever holds the signatures above can make a source say anything. That alone gets no false loan through, because the feed has to be wrong in the same way. But if it is your only second source, it can stop all loans.
- **Chainlink's prices are on Stellar since 21 September 2026,** and its contracts got new code on 28 September. That is a short record.
- **Six entries in RedStone's contract, two for each token, are paid until ledger 66,337,750,** about 3 January 2027. Anybody can prolong them. If nobody does, the next borrower's transaction [restores them](https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival) and pays for it.

## A new pool

The two pools above can use it only for new loans. A new pool can start with the full lock. [`examples/new-pool.json`](../examples/new-pool.json) has these three assets with RedStone, Chainlink and the numbers above, and `node scripts/new-pool.ts --plan` lists the calls ([how](DOOR.md#open-a-pool-with-the-door)). To take one source only, delete the other from the file.

## Check it

```sh
node eval/second-sources/recompute.ts                              # the loans again, offline
cargo test --locked -p firebreak-replay-lab --test second_sources  # our built contracts against theirs
```

The second one runs our engine and our door, the built files in `deployments/wasm`, against the code and data of RedStone, Chainlink, Reflector and the pools' price contract, as they were at ledger 66,222,160 (27 December 2026, 20:11 UTC). Real prices pass with each source alone and with both. A feed price that is 19% off is refused, and without the door the same pool lends at it. A second price that is too old counts for nothing. The pool in that test is our own, and the money in it is made up.
