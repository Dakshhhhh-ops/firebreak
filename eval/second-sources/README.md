# Second price sources for XLM, USDC and EURC

**[The lock](../../docs/DOOR.md) lends only if a second price source agrees with the feed that the pool reads. For XLM, USDC and EURC we found two on Stellar's main network that it can read as they are: RedStone and Chainlink.** With either of them it would have allowed all 910 real requests that Fixed v2.1 and BLNT Fixed had from 17 to 27 December 2026 ([how we tried them](#how-we-tried-them)).

Those two pools have no other assets, and they are [the only ones on Blend and its forks that lend today](../../packages/census/demand/demand-2026-12-28.md). **The lock alone can't go in there,** because their admin can only set the status. [With a small contract in between](../../docs/DOOR.md#a-pool-whose-admin-can-only-set-the-status) it can, for new loans. Nobody asked us for this page. The pools, RedStone and Chainlink had no part in it. [The long version](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/second-sources/README.md), as of 28 December 2026.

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

Signatures read on 27 December 2026. Reflector's feed of Stellar's own exchange is no good second source here: the same operators run it, and for USDC it always answers exactly 1 (`python eval/second-sources/fetch.py usdc`).

## The numbers we propose

| | XLM | USDC | EURC |
|---|---|---|---|
| The second price may differ from the feed by | 6.9% | 2.88% | 2.88% |
| The feed may jump from its own median by | The second price decides | 3% | 3% |
| RedStone's price counts for | 30 minutes | 30 minutes | 13 hours |
| Chainlink's price counts for | 6 hours | 25 hours | 25 hours |

[`policies.json`](policies.json) has the whole policies, as the engine's `set_policy` takes them. Take both sources for each asset. The lock's ceiling per hour isn't in there, because only the owner can choose that.

- **XLM really jumps.** In 13 months the pools' feed had it [up to 9.9% from its median](../fixed-v2.1-example.md#results-on-the-recorded-rounds), and we found no wrong price among them. A limit on jumps would have stopped honest people in those moments. So for XLM the second price alone decides (`require_ref` on).
- **USDC and EURC hardly move, and these pools count them at 95%,** as collateral and as debt. So two prices that are wrong together pay for an attack from 10.8% on. With XLM's 6.9% for each of the two that would be possible, with 2.88% it isn't.
- **Chainlink's price of XLM should not count for a whole day.** In May 2026 XLM moved by 33% within 25 hours. If Chainlink had stood still then, and somebody had moved the feed as well, an attack could have paid. With 6 hours we found no such moment in 13 months ([the numbers](#what-still-gets-through)).

## What each choice costs

| | If the source falls silent | Whoever wants to cheat |
|---|---|---|
| RedStone alone | After 30 minutes nobody in debt can borrow or take collateral out, for EURC after 13 hours | Has to make the feed and RedStone wrong |
| Chainlink alone | The same after 6 hours for XLM and 25 for the others. For XLM this happened 0.6% of the time in three months, because the price hardly moved | Has to make the feed and Chainlink wrong |
| Both, as we propose | The other one keeps the lock open | Can choose the weaker one, because one that agrees is enough |

Paying back, and leaving without a debt, works in every case. In our test a loan with three assets took 48 million instructions with one source for each and 54 million with both, of 400 million. One reading costs about 0.001 XLM at RedStone and 0.004 to 0.025 XLM at Chainlink.

## What is weak about it

- **If the feed and one second source are wrong together, the lock lends,** in our test from the fourth round on, up to its ceiling per hour, and two hours later the same amount again. If the feed climbs alone, the lock refused all 69 rounds, and the same pool without it paid after 20 minutes ([both tests](#a-feed-that-climbs-and-two-that-climb-together)).
- **RedStone's prices are this fresh only since 9 November 2026.** Before that it wrote USDC only when the price moved, or after 12 hours. With RedStone alone and these numbers, loans with USDC would have been closed at 13,159 of 27,619 rounds since 22 September. It changed one setting, and it can change it again without asking anybody. That is another reason to take both sources. Even with both, XLM had no second price at 39 rounds, the last on 1 November.
- **All three most likely read the same large exchanges.** That is our guess, we could not check it. A false price there could reach the feed and both sources. Then only the lock's ceiling is left.
- **These are prices of USDC and EURC in general, not of the tokens on Stellar.** If only Stellar's USDC lost its value, none of the three would show it.
- **An old price may be the last one of a source that broke.** For EURC you would only know after 13 hours, with Chainlink alone after 25.
- **You trust more people.** Whoever holds the signatures above can make a source say anything. That alone gets no false loan through. But if it is your only second source, it can stop all loans.
- **Chainlink's prices are on Stellar since 21 September 2026,** and its contracts got new code on 28 September. That is a short record.
- **Six entries in RedStone's contract are paid until ledger 66,337,750,** about 3 January 2027. If nobody prolongs them, the next borrower's transaction restores them and pays for it.

## How we tried them

**910 real requests, with RedStone, with Chainlink or with both as the second price: 0 would have been refused, 0 couldn't be judged.**

Our own recomputation from public on-chain data, offline and with nothing to install (Node 22.18 or newer), in about 15 seconds:

```sh
node eval/second-sources/recompute.ts
```

It writes all results to `results.json`.

## The real loans

The 842 loans of the two pools in [our count of ten days](../real-loans/README.md), 17 to 27 December 2026, and the 68 other requests that took collateral out and left a debt. `verdicts.csv` lists all 910 with prices and answers.

| Second price | Requests | Allowed | Refused | Can't be judged | Left a debt | Of these, allowed |
|---|---|---|---|---|---|---|
| RedStone and Chainlink | 910 | 910 | 0 | 0 | 170 | 170 |
| RedStone alone | 910 | 910 | 0 | 0 | 170 | 170 |
| Chainlink alone | 910 | 910 | 0 | 0 | 170 | 170 |

The other 740 are flash loans that were paid back in the same transaction. The lock lets those pass at any price, so only the 170 needed its yes: 139 on Fixed v2.1 and 31 on BLNT Fixed.

No request met a strange price either:

| | Requests that needed its price | Furthest from the feed's own median | Furthest from the closest second price |
|---|---|---|---|
| XLM | 519 | 2.41% | 1.51% |
| USDC | 454 | 0.09% | 0.16% |
| EURC | 39 | 0.11% | 0.17% |

With a feed price that is 20% too high or too low in front of each request, every one is refused.

## Three months

Ten quiet days say little. So we asked the same at every round of the pools' feed since both sources have prices for all three assets on Stellar, 22 September to 27 December 2026. That is 27,619 rounds of about five minutes.

| Second price | Asset | Rounds | Allowed | Refused | No second price | No price for the pool either |
|---|---|---|---|---|---|---|
| RedStone and Chainlink | XLM | 27,619 | 27,574 | 0 | 39 | 6 |
| RedStone and Chainlink | USDC | 27,619 | 27,613 | 0 | 0 | 6 |
| RedStone and Chainlink | EURC | 27,619 | 27,613 | 0 | 0 | 6 |
| RedStone alone | XLM | 27,619 | 26,790 | 0 | 823 | 6 |
| RedStone alone | USDC | 27,619 | 14,454 | 0 | 13,159 | 6 |
| RedStone alone | EURC | 27,619 | 27,613 | 0 | 0 | 6 |
| Chainlink alone | XLM | 27,619 | 27,453 | 0 | 160 | 6 |
| Chainlink alone | USDC | 27,619 | 27,613 | 0 | 0 | 6 |
| Chainlink alone | EURC | 27,619 | 27,613 | 0 | 0 | 6 |

- **No price was refused in the 27,619 rounds of any asset.** We took every one of these prices for honest. The reasons: we know of no false price on this feed in that time, and none was further from RedStone's newest price than 4.544% (XLM), 0.241% (USDC) or 1.592% (EURC). That is no independent proof. A small wrong price inside these limits would look the same.
- **"No second price" means closed.** With RedStone alone, USDC would have been closed for 13,159 rounds, almost half of the time.
- **That was before RedStone changed its settings** on [9 November 2026](https://github.com/redstone-finance/redstone-oracles-monorepo/commit/4a5d818554ec6def902777f204decf5817e9195a). In the 13,700 rounds since 10 November, RedStone alone and both together left no round without a second price, and Chainlink alone four, all for XLM. **It can change them again,** and it needn't ask any pool.

## How fresh and how close

Since 10 November, against the pools' feed at each of its rounds:

| Source | Asset | New prices a day | Longest silence | Older than an hour | Distance: median | 99% of rounds | Largest |
|---|---|---|---|---|---|---|---|
| RedStone | XLM | 383.8 | 11 minutes | 0% | 0.091% | 0.559% | 4.544% |
| RedStone | USDC | 289.9 | 6 minutes | 0% | 0.085% | 0.197% | 0.241% |
| RedStone | EURC | 18 | 12 hours | 62.11% | 0.096% | 0.22% | 0.312% |
| Chainlink | XLM | 59.9 | 6.3 hours | 24.23% | 0.149% | 0.53% | 2.959% |
| Chainlink | USDC | 1.1 | 24 hours | 95.88% | 0.084% | 0.198% | 0.244% |
| Chainlink | EURC | 1.2 | 24 hours | 95.54% | 0.118% | 0.477% | 0.735% |

The age limit matters when a source breaks: its last price then counts for that long.

## What still gets through

A feed price may be this far from the real one and still pass, at the worst round since 22 September: XLM -10.96% to +8.23%, USDC -3.08% to +2.92%, EURC -4.45% to +3.34%. Both pools count XLM at 75% and USDC and EURC at 95%, as collateral and as debt, so one such price pays for no attack. For two at once:

| Collateral and debt | Two wrong prices are worth up to | The same, if XLM's second price stood still for 6 hours | For 25 hours | An attack pays from |
|---|---|---|---|---|
| XLM as collateral, USDC borrowed | 1.12 | 1.35 | 1.47 | 1.40 |
| XLM as collateral, EURC borrowed | 1.13 | 1.37 | 1.49 | 1.40 |
| USDC as collateral, XLM borrowed | 1.16 | 1.38 | 1.66 | 1.40 |
| USDC as collateral, EURC borrowed | 1.08 | 1.08 | 1.08 | 1.11 |
| EURC as collateral, XLM borrowed | 1.16 | 1.38 | 1.67 | 1.40 |
| EURC as collateral, USDC borrowed | 1.07 | 1.07 | 1.07 | 1.11 |

The two middle columns take the largest move of XLM within that time in 13 months, about 33% on 29 to 31 May 2026. All of this holds only while the second price itself is right.

## A feed that climbs, and two that climb together

Since [22 December 2026](https://github.com/reflector-network/reflector-node/commit/cb138a3c942c1a431ebc69c04d53ec382b9cdb31) Reflector, by its public code, moves a published price by at most 10% per round of five minutes. We don't know if that limit is on at every feed. February's false price, 101 times the real one, would now take 49 rounds. **But an attacker needn't go that far.** In a pool without the lock, a loan is worth more than its collateral after 2 to 4 rounds, which is 10 to 20 minutes.

The test lets the feed climb by 10% a round for 49 rounds, then stand still for 20 more, so that the false price is the feed's own median. In every round somebody asks for a loan worth 1% more than its collateral.

| Who is wrong | Asset, and its second prices | Pool without the lock | The same pool with the lock |
|---|---|---|---|
| The feed | USTRY: RedStone, the issuer's feed, or both | pays from round 2 on | refuses all 69 rounds |
| The feed | XLM: RedStone and Chainlink | pays from round 4 on | refuses all 69 rounds |
| **The feed and one second price, together** | USTRY: RedStone climbs, the issuer's feed stays honest | pays from round 2 on | **pays from round 58 on, up to the hourly ceiling** |
| **The feed and one second price, together** | XLM: RedStone climbs, Chainlink stays honest | pays from round 4 on | **pays from round 4 on, up to the hourly ceiling** |

**So a feed and one second price that climb together get through, and then only the ceiling is left.** In the test it is 50,000 USDC an hour, 5% of what the pool holds. The lock paid that much, refused the next loan of that hour (`OverCeiling`), and two hours later paid the same again. That goes on until somebody notices. For USTRY it takes 58 rounds because there the feed's own median has to be normal too (`require_ref` off).

```sh
cargo test --locked -p firebreak-replay-lab --test second_sources climb -- --nocapture
```

The code of Blend's pool and of all price contracts is the one on the main network. The pool is our own, with 1,000,000 USDC that we made up, signatures are not checked, and the new prices are written straight into the storage of the feed and of RedStone.

## The token of February

On 22 February 2026 the feed said 106.74 dollars for USTRY, at two rounds in a row. The real price was about 1.06, and [somebody borrowed $10.87 million](../../docs/DETAILS.md#the-incident-22-feb-2026-utc). Which second price could the lock have asked that night?

| Second price | At the first false round, 00:15:22 UTC | Form the engine reads | Counts for |
|---|---|---|---|
| The feed we attribute to the token's issuer, Etherfuse: `CBWUSO5XZICR4FPKAQ4YDIYNZ2T26QMKUHWOSMPMWTXHFP3SJTAXGNCK` | 1.05792, [12 seconds old](https://stellar.expert/explorer/public/tx/21ef2be91ae24703ec92fb0c56896e6cf4f1655e7362b89d04c28312be94c379) | Yes | 10 minutes. The contract itself gives out nothing older |
| RedStone | 1.057861, [15.3 hours old](https://stellar.expert/explorer/public/tx/6433659d5c22e5156afffbc507ea540a96765bb23df2454a0bb34090fdce2b87) | Not then. Since 12 May 2026 it is | 13 hours. In February it wrote once a day, so it would have needed 25 |

With the issuer's feed, the lock would have refused both false rounds, 00:15 and 00:20, and lent again at 00:25. Three things belong to that result:

- **We chose this source after the event.** Nobody had it in a policy that night, and the lock didn't exist.
- **A single key writes it, and can replace its code** (account `GDH3FRHOOWXYXEASH43N2VOVFOPJSVJF3EQFSLBLJYFPHOUAF4N4AETH`, read on 27 December 2026). We attribute it to Etherfuse because that account is also the admin of [Etherfuse's Blend pool](../etherfuse-example.md), and because Etherfuse publishes [the code for such a feed](https://github.com/etherfuse/reflector-contract). Its page doesn't name this address.
- **RedStone and that feed count as one origin, not two.** In all 6 pairs we could compare, RedStone's price was the issuer's number, to 0.0001%. If the issuer is wrong, both are.

Would the lock have been a burden in the other months? Every round from 24 November 2025 to 21 December 2026, 112,630 of them, with the issuer's feed as the second price:

| Rounds | Allowed | Refused | No second price | Too little history |
|---|---|---|---|---|
| 112,630 | 112,544 | 2 | 75 | 9 |

- **The two refused rounds are the two false ones.** Here "honest" means every other round. The furthest of those from the issuer's price was 1.22% off, half of them less than 0.101%.
- **The 84 rounds without an answer are 7 hours without new loans.** Most of them were on 20 and 21 February, when the issuer's feed was silent for 6.5 hours.
- **The 13 months have one attack in them.** This says how the lock treats honest people, and little about how it treats attackers.

RedStone's price of USTRY is up to 12 hours old today (longest gap in the last week: 43,220 seconds), so a pool that has only RedStone for it needs `max_age` of 13 hours. If RedStone breaks, its last price still counts for that long.

The same night with the real contracts, every price of both feeds from 21 February 22:30 to 22 February 02:00:

```sh
cargo test --locked -p firebreak-replay-lab --test second_sources februarys_night
```

## A new pool

The two pools above can use it only for new loans. A new pool can start with the full lock. [`examples/new-pool.json`](../../examples/new-pool.json) has these three assets with RedStone, Chainlink and the numbers above, and `node scripts/new-pool.ts --plan` lists the calls ([how](../../docs/DOOR.md#open-a-pool-with-the-lock)). To take one source only, delete the other from the file.

That pool reads Reflector's feed of Stellar's own exchange, because Blend can ask that one directly, and RedStone and Chainlink as second prices, with the limits above. At 13,675 of the 13,691 rounds of that feed from 10 November to 27 December 2026, and with RedStone alone, the lock would have allowed each of the three. At the other 16 the feed had missed rounds before, and the file asks for 18 of the 19 earlier prices (`min_history`). With 9, as in the policies above, it would have been all of them. With Chainlink as well it closes no more often, because one that agrees is enough. The furthest from RedStone was XLM with 5.08%, on a limit of 6.9%. That feed counts in USDC and always says 1 for it. So for USDC the lock compares RedStone's price with 1, and stops loans if it is more than 2.88% away.

If XLM's own median had to be normal too, three rounds on 4 December would have been refused. RedStone agreed with the feed at those rounds.

## How it was done

- **The pools' price** is every round of the Reflector feed that both pools read, the same data as in [the other count](../real-loans/README.md#how-it-was-done). **RedStone's prices** come from the signed payloads in its accounts' calls. All 3,815 from 20 to 27 December were in the contract's events too (`fetch.py compare` does it again for the last seven days). **Chainlink's** are all rounds that its contract on Stellar keeps.
- **The judge** is the site's `decide.ts` with the lock's own steps around it. No request is judged with a price from its own ledger or a later one.
- **The contracts themselves** ran too: `crates/replay-lab/tests/second_sources.rs` puts our built engine and lock in front of the code and data of all price contracts, copied to `contracts.json` at ledger 66,222,160. Real prices pass with each source alone and with both. A feed price that is 19% off is refused, and without the lock the same pool lends at it. The pool and its money are our own.

`fetch.py` read all of it from public servers. It needs no key and sends nothing.

## Limits

- Ten days of requests and three months of prices, and no attack in either. This shows what the lock costs honest people, not that it stops anybody.
- The lock's ceiling per hour isn't in the counts. [What that would have refused](../real-loans/README.md#a-limit-per-hour) is a separate one.
- Liquidations aren't in here. The two pools had seven in those days ([the list](../real-loans/liquidations.csv)). Five paid the debt back at once and would not have asked the lock. Two, on BLNT Fixed, kept it. We didn't judge those two, but all three prices passed at every round of those days.
- We judged when a round of the feed came in and when a request came. A source can be too old in between.
- That a source stands still at the worst moment and somebody moves the feed as well has not happened in this data. The table above only says what it could have cost.
- BLNT Fixed runs a fork's pool code. These counts say nothing about that code. [The lock has since run on a copy of it](../../docs/SWITCH.md#costs-and-checks).
- `contracts.json` holds the compiled contracts of others for that test, under their own licenses, not ours. RedStone and Chainlink: Business Source License 1.1 (`LICENSE-redstone.txt`, `LICENSE-chainlink.txt`). Reflector's feed, the issuer's copy of it and the pools' price contract: MIT (`LICENSE-mit.txt`).
