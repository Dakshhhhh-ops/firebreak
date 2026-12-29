# Wrong prices elsewhere: how often, how much, and what our rule says to them

**Since 2020 wrong prices took $582.7 million from 57 lending protocols, in 62 cases. The same rule would have refused 16 of the 20 largest, 14 of them judged at prices we read from the chains.** By money, that is $480.0 million of $536.3 million. $216.2 million came back, half of it because one chain was wound back.

This is a calculation after the fact. Nothing of ours ran on these protocols, and their teams had no part in it. It assumes that somebody had stored each price every five minutes, which outside Stellar was not so. How often the rule would have refused honest people there is [a count of its own](#false-alarms-in-the-30-days-before). We published [the definition](RULES.md) before we counted. One command gives every number here, offline and with nothing to install (Node 22.18 or newer):

```sh
node eval/attacks-elsewhere/count.ts
```

## What gets through

- **A price that stands still while the market falls.** In May 2022 LUNA's feed on BNB Chain stopped at its lowest allowed price, $0.107. Large exchanges had about a cent. The feed never jumped, so the rule sees nothing, and we found no second price for LUNA on that chain. A ceiling of 5% an hour would have held back $5.2 million of $14.4 million in loans (Venus).
- **A small move with very large loans.** UwU Lend's price was pushed 4% down for the loan, then back up for the liquidation. Our limit is 7.5%, for the rule and for the second source. Only a ceiling limits that.
- **Prices we can't see.** Loopscale's own contracts computed the wrong price, and for Pando Rings we found neither times nor prices. We count both against us.
- **A wrong price that is held.** After about 50 minutes the wrong price is the median, and the rule lets it pass ([test](count.test.ts)). Mango's price was wrong for at most 26 minutes. Whoever had waited longer would have got through, and a second source would not have helped: the same person had bought MNGO on all three exchanges that made the price.
- **Whoever may change the protocol.** Drift lost $295 million in April 2026. The attackers [got the council's signatures](https://www.halborn.com/blog/post/explained-the-drift-hack-april-2026) and added a coin of their own, whose price they had made with their own trades. No price check stops that. With the four cases of this kind the count is $899.2 million from 61 protocols in 66 cases. RULES.md has a dated note on why we keep them apart.
- **Real moves, and tokens without backing.** In May 2021 XVS [doubled and halved within hours](https://www.theblock.co/post/105301), on the large exchange where it traded most, and Venus was left with more than $95 million of loans not covered. Some analysts suspected manipulation, but we found nobody who showed that the borrower made the price, so it isn't in our count. We didn't test the rule on it. The rule also doesn't see collateral that somebody minted out of nothing and that still has its normal price.

One refusal is luck. Most of Blizz's money left when LUNA's feed was moving again, but behind the market. The rule refuses those loans because the feed's own price was falling fast, not because it knew the right one. While the feed stood still, it refuses nothing. Without this case it is 15 of 20.

## The 20 largest

"Price" is the median of the 19 five-minute prices before the loan, then the price read for the loan (with several loans, the largest). "Wait" is the time from the first wrong price to the first loan at one. "Real" means that we read the prices from public nodes and ran the project's own code ([`decide.ts`](../../packages/web/src/lib/decide.ts), frozen numbers) on every loan. "Report" means judged from the report's numbers. A percentage is the share of the borrowed money.

| Date | Protocol | Lost, $ million | Price | Wait | Prices from | Our rule |
|---|---|---|---|---|---|---|
| 2021-10-27 | [CREAM](https://immunefi.com/blog/bug-fix-reviews/hack-analysis-cream-finance-oct-2021/), Ethereum <!-- cream-2021-10 --> | 130.0 | yUSD: 0.000279 → 0.000559 ETH | same transaction | real | Refused by the jump rule |
| 2026-08-30 | [Tectonic](https://bitquery.io/investigations/tectonic-exploit-120-million), Cronos <!-- tectonic-2026-08 --> | 120.4 | TONIC: 1 → almost 300 times | at most 11 minutes | report | Refused by the jump rule |
| 2022-10-11 | [Mango Markets](https://cftc.gov/media/8046/enfeisenbergcomplaint010923/download), Solana <!-- mango-2022-10 --> | 114.0 | MNGO: $0.04 → $0.54 | at most 26 minutes | report | Refused by the jump rule |
| 2022-11-06 | [Pando Rings](https://defillama.com/protocol/pando-rings), Mixin <!-- pando-2022-11 --> | 20.0 | sBTC-WBTC pool token: not found | not found | none | Gets through: a missing fact counts against us |
| 2024-06-10 | [UwU Lend](https://h.chaincatcher.com/en/article/2128550), Ethereum <!-- uwu-2024-06 --> | 19.3 | sUSDe: $1.030 → $0.988 | same transaction | real | Only limited by the ceiling |
| 2022-04-02 | [Inverse Finance](https://www.certik.com/resources/blog/inverse-finance-02-april-2022), Ethereum <!-- inverse-2022-04 --> | 14.5 | INV: $394 → $20,927 | 15 seconds | real | Refused by the jump rule |
| 2022-05-12 | [Venus](https://halborn.com/explained-the-luna-price-dip-exploits-may-2022/), BNB Chain <!-- venus-2022-05 --> | 11.2 | LUNA: $0.107 → $0.107, market about $0.01 | hours | real | Only limited by the ceiling |
| 2026-02-22 | [YieldBlox](https://stellar.expert/explorer/public/tx/3e81a3f7b6e17cc22d0a1f33e9dcf90e5664b125b9e61f108b8d2f082f2d4657), Stellar <!-- yieldblox-2026-02 --> | 10.9 | USTRY: $1.06 → $107 | 5 minutes | real | Refused by the jump rule |
| 2022-04-28 | [DEUS Finance](https://www.coindesk.com/tech/2022/04/28/how-deus-finance-was-exploited-for-134m-on-fantom/), Fantom <!-- deus-2022-04 --> | 10.0 | USDC-DEI pool token: $2.0 → $20.9 million | same transaction | real | Refused by the jump rule |
| 2025-06-25 | [Resupply](https://blocksec.com/blog/in-depth-analysis-and-reflections-on-the-resupply-protocol-attack-incident), Ethereum <!-- resupply-2025-06 --> | 9.6 | cvcrvUSD share: 1 → 2 × 10²¹ times | same transaction | real | Refused by the jump rule |
| 2026-07-11 | [Bonzo Lend](https://www.quillaudits.com/blog/hack-analysis/bonzo-fiance-zero-signature-exploit), Hedera <!-- bonzo-2026-07 --> | 9.1 | SAUCE: 0.197 → 10¹² HBAR | 8 seconds | real | Refused by the jump rule |
| 2024-11-16 | [Polter Finance](https://www.certik.com/blog/polter-finance-incident-analysis), Fantom <!-- polter-2024-11 --> | 8.7 | BOO: $1.18 → $1.4 × 10¹⁸ | same transaction | real | Refused by the jump rule |
| 2026-08-27 | [Moonwell](https://forum.moonwell.fi/t/post-mortem-mamo-market-incident-on-base/2208), Base <!-- moonwell-2026-08 --> | 8.7 | MAMO: $0.0105 → $0.321 | 5 minutes | real | Refused by the jump rule (99.6%) |
| 2022-10-18 | [Moola Market](https://www.certik.com/blog/moola-market), Celo <!-- moola-2022-10 --> | 8.4 | MOO: 0.0238 → 4.81 CELO | under 2 minutes | real | Refused by the jump rule (99.8%) |
| 2022-05-13 | [Blizz Finance](https://halborn.com/explained-the-luna-price-dip-exploits-may-2022/), Avalanche <!-- blizz-2022-05 --> | 8.3 | LUNA: $0.0023 → $0.0031, market about $0.0001 | hours | real | Refused by the jump rule (91.7%) |
| 2020-12-18 | [Warp Finance](https://www.theblock.co/post/88645), Ethereum <!-- warp-2020-12 --> | 7.7 | DAI-ETH pool token: $58.8 → $135 | same transaction | real | Refused by the jump rule (4 of 5 price reads) |
| 2024-07-19 | [Rho Markets](https://dedaub.com/blog/rho-markets-incident/), Scroll <!-- rho-2024-07 --> | 7.5 | ETH: $3,384 → $63,653 | 1 minute | real | Refused by the jump rule |
| 2022-12-10 | [Lodestar](https://www.certik.com/blog/TqTyq4vYHl8JzS7zyJye9-lodestar-finance-incident-analysis), Arbitrum <!-- lodestar-2022-12 --> | 6.5 | plvGLP: 0.000719 → 0.00121 ETH | same transaction | real | Refused by the jump rule |
| 2022-06-16 | [Inverse Finance](https://blocksec.com/blog/our-take-on-the-inverse-finance-security-incident-price-manipulation-attack), Ethereum <!-- inverse-2022-06 --> | 5.8 | yvCrv3Crypto: $978 → $2,832 | same transaction | real | Refused by the jump rule |
| 2025-04-26 | [Loopscale](https://www.halborn.com/blog/post/explained-the-loopscale-hack-april-2025), Solana <!-- loopscale-2025-04 --> | 5.8 | RateX PT: not found | not found | none | Gets through: a missing fact counts against us |

YieldBlox is the only case on Stellar in the list that fits the definition. Our rule was designed after it. Without February's attack, it is 15 of 19. The rule refuses 14 of the 16 cases with real prices. None of the 16 refusals in the table needed a second source. [`cases.json`](cases.json) has the other sources, where each price came from, what moved it and what we know about a second one.

## False alarms in the 30 days before

The table above looks back at attacks. So we also asked what the same rule would have said at the same places before them, at every five-minute mark of the 30 days that end an hour before the first loan. [The definition](RULES.md) was public before this count. Every refusal counts as a false alarm, also when the price really crashed.

**10 of 16** cases with data had no false alarm. At Tectonic, Moonwell, Inverse and Moola the rule would have closed for 0.1% to 0.8% of the time, once to six times in 30 days. At Venus and Blizz it was 4.9%, all of it in LUNA's crash.

**5 of 1,023 real loans** by people with that asset at Inverse, Moonwell and Tectonic would have been refused, 4 of them at Inverse.

| Protocol | Asset | Marks judged | Refused | Share | Times it closed | Longest, minutes |
|---|---|---|---|---|---|---|
| CREAM <!-- cream-2021-10 --> | yUSD | 8,640 | 0 | 0.00% | 0 | 0 |
| Tectonic <!-- tectonic-2026-08 --> | TONIC | 8,640 | 9 | 0.10% | 1 | 45 |
| UwU Lend <!-- uwu-2024-06 --> | sUSDe | 8,640 | 0 | 0.00% | 0 | 0 |
| Inverse Finance <!-- inverse-2022-04 --> | INV | 8,640 | 67 | 0.78% | 6 | 105 |
| DEUS Finance <!-- deus-2022-04 --> | USDC-DEI pool token | 1,877 | 0 | 0.00% | 0 | 0 |
| Venus <!-- venus-2022-05 --> | LUNA | 8,640 | 422 | 4.88% | 46 | 355 |
| YieldBlox <!-- yieldblox-2026-02 --> | USTRY | 8,598 | 0 | 0.00% | 0 | 0 |
| Resupply <!-- resupply-2025-06 --> | cvcrvUSD share | 8,640 | 0 | 0.00% | 0 | 0 |
| Bonzo Lend <!-- bonzo-2026-07 --> | SAUCE | 8,640 | 0 | 0.00% | 0 | 0 |
| Moonwell <!-- moonwell-2026-08 --> | MAMO | 8,640 | 21 | 0.24% | 2 | 55 |
| Moola Market <!-- moola-2022-10 --> | MOO | 8,640 | 68 | 0.79% | 4 | 135 |
| Blizz Finance <!-- blizz-2022-05 --> | LUNA | 8,640 | 422 | 4.88% | 49 | 345 |
| Warp Finance <!-- warp-2020-12 --> | DAI-ETH pool token | 472 | 0 | 0.00% | 0 | 0 |
| Rho Markets <!-- rho-2024-07 --> | ETH | 7,440 | 0 | 0.00% | 0 | 0 |
| Lodestar <!-- lodestar-2022-12 --> | plvGLP | 1,299 | 0 | 0.00% | 0 | 0 |
| Inverse Finance <!-- inverse-2022-06 --> | yvCrv3Crypto | 4,095 | 0 | 0.00% | 0 | 0 |

<!-- no data: mango-2022-10, pando-2022-11, polter-2024-11, loopscale-2025-04 -->
No data in 4 of the 20 cases. Mango's price service had no history for us, Loopscale's own contracts worked out the price, and for Pando Rings we found no prices. Polter's price source had existed for less than four hours.

- LUNA was a real crash. All refusals at Venus and Blizz fall on 9 to 12 May 2022, when LUNA lost nearly everything. Before that there was none. In such days the rule closes again and again.
- At Moola most refusals fall on 13 October 2022, five days before the attack. MOO lost about 80% of its price in CELO in four hours, by the same price source. We didn't find out why, and count it as a false alarm.
- People borrow when prices move, so marks say too little. At three of the four other places where it closed we also looked up the real loans. Of the loans by people who had the asset as a deposit or a debt there, it would have refused 4 of 131 at Inverse ([1](https://etherscan.io/tx/0xc7b5034872291681d587e9649d2885f70019ad5df922026070b4d2d2c213a96d), [2](https://etherscan.io/tx/0x482f67e83621abf4738703d51020be30a02f1596ff303f4b15ea306e2fe040bb), [3](https://etherscan.io/tx/0xd9ac72d237534e57bb1270b7b00655d86d255108ce98b348e8006f2057a082f4), [4](https://etherscan.io/tx/0xd894d031ad4b154788ea0149456c9eea1693a7d1573d0811b078332c705f00ca)), [1](https://basescan.org/tx/0x9f7df4da1175ae24d2011587b4b9d381539414e1c6ea2326c57fd28d64b8f695) of 216 at Moonwell and none of 676 at Tectonic. So at Inverse 3.1% of the real loans, but 0.8% of the marks. For Venus, Blizz and Moola we didn't look up loans.
- Deposits, repayments and leaving without a debt don't ask the rule. What it refuses are loans, and taking out collateral while in debt. We counted only the loans.
- A short record. Five sources were younger than 30 days or gave no price at first: Warp (1.6 days judged), Lodestar (4.5), DEUS (6.5), Inverse in June (14) and Rho (26).
- Some of these prices can hardly move, such as a vault's share price. Resupply's was the same at every mark. No refusals there say little.
- At YieldBlox the 30 days belong to the 101 days of prices from which we chose the rule's limit. So the 0 there is no test.
- 30 days are short, and this is hindsight too. For 13 months of prices on Stellar see [the main test](../README.md).

```sh
node eval/attacks-elsewhere/quiet.ts     # offline, two seconds
```

The prices are in `quiet.json.gz`, read by `fetch-quiet.ts`. The block at each mark is worked out between blocks one to two hours apart whose times we read, so a mark can be off by some blocks. Moola's price is stored and stands for hours. We asked for it every two hours, and in between where two answers differ. The real loans are in `quiet-loans.json`, read by `fetch-quiet-loans.ts`. A loan is judged at the last mark before it. We count a borrower who has the asset as a deposit there, owes it or borrows it.

## The count

DefiLlama's [public list of thefts](https://api.llama.fi/hacks), read on 27 December 2026 at 20:21:56 UTC: 1,452 entries. We read the 409 that have to do with prices or loans, or say nothing about their cause. Each has its group and a reason in `cases.json`.

| Year | Cases | Lost, $ million | Came back |
|---|---|---|---|
| 2020 | 3 | 11.7 | 5.8 |
| 2021 | 3 | 133.7 | 0.0 |
| 2022 | 16 | 205.6 | 77.2 |
| 2023 | 11 | 15.2 | 7.4 |
| 2024 | 8 | 40.3 | 8.6 |
| 2025 | 9 | 19.6 | 6.0 |
| 2026 | 12 | 156.6 | 111.2 |

Three cases (CREAM, Tectonic, Mango) are more than 60% of the sum, and two of them we judged from reports. In 7 of the 62 cases ($24.9 million) the protocol lent out a coin that it makes itself, so the loss is worth less than its number.

| Kept apart, not in the sum | Cases | $ million |
|---|---|---|
| Stolen rights | 4 | 316.5 |
| Own books | 19 | 117.5 |
| Real moves | 1 | 100.0 |
| Trades | 7 | 56.9 |
| Liquidations | 12 | 24.1 |
| Can't tell | 9 | 5.8 |

## What this doesn't show

- **The row of earlier prices is an assumption in our favour.** The rule needs prices that were stored before the loan. Stellar's Reflector stores them every five minutes. On the other chains somebody would have had to do that, also for prices that a contract only computes when asked.
- **Attackers adapt.** We judge what happened. Somebody who knew the rule would have held the price longer or moved it less.
- **The list has mistakes.** It counts Venus in 2021 as a theft of $100 million, calls Rho's wrong setting a stolen key and has two events twice. We checked the 20 largest against other sources and took the lower number. The 42 smaller ones rest on the list, with a few corrections named in `cases.json`. Thefts that nobody reported are missing.
- **How often the rule refuses honest loans** is a question of its own: [the part above](#false-alarms-in-the-30-days-before) for these protocols, and [ten days of real loans](../real-loans/README.md) for Stellar.
- **Not read:** the third UwU transaction, Tectonic's prices during the attack (the chain was wound back), Mango's prices (the price service had no history for us). For Lodestar no free node replays the transaction, so we took the price before and after it.

`fetch-prices.ts` reads the prices again from free public nodes. `count.test.ts` runs in `make test-js` and checks the numbers on this page.
