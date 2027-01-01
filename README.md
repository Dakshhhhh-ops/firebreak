# Attack log

The same attack on two equal pools about every five minutes, one of them with the price door. The rules were written before the first round: [docs/ATTACK-LOG.md](https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/ATTACK-LOG.md). The log ends on 2027-01-12 20:00 UTC.

**1,169 rounds** from 2026-12-27 22:55 to 2027-01-01 01:00 UTC, 20 of them disturbed. 0 more never finished. Door `CAIP3IP3UWT5NZHXKGCUKQHDZXZEDN6DYRY46QCQ7ZM527623TI7M5YO`, code `4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1`.

| Attack at the bad price | Pool without the door | Pool with the door, straight past it | Through the door |
|---|---|---|---|
| one loan of 1,000 sUSDC | paid 1,149 of 1,149 | paid 0 of 1,149 | paid 0 of 1,149 |
| February's three loans in one transaction | paid 1,149 of 1,149 | paid 0 of 1,149 | paid 0 of 1,149 |
| a flash loan of 1,000 sUSDC that is never paid back | paid 1,149 of 1,149 | paid 0 of 1,149 | paid 0 of 1,149 |
| 150 of 153 XLM collateral taken out while owing 10 sUSDC | paid 1,149 of 1,149 | paid 0 of 1,149 | paid 0 of 1,149 |
| the loan again, through the pool's submit_with_allowance | paid 1,149 of 1,149 | paid 0 of 1,149 | the door has no such function |

The pool without the door paid out 16,121,033 USD, the pool with the door 0 USD.

Normal loans through the door: 3,447 asked, 3,447 paid, 0 refused.

The door was closed again after 1,149 of 1,169 rounds: the pool's minimum collateral was back at the largest number there is. 0 attacks never reached a ledger after the bad price and are not counted above. The longest pause between two rounds was 30 minutes.

- Test network, invented prices, our own pools, a contract nobody has audited.
- There are two pairs of pools from the same script, with the same door code: the log attacks only its own (deployments/testnet-attack.json), because a round rewrites the prices and would spoil the attack of a visitor on the other (deployments/testnet-door.json).
- usd is everything the pools paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- Not attacked here, because it gets through or is not covered: liquidations, both price sources wrong at once, and a slow climb of the price. See docs/DOOR.md.

## Disturbed and unfinished rounds

- 2026-12-28 15:10: stopped early: Funding address GA753N4QVOJD7JWNI6WMDPMRO7HZ6AFX5OA3ORVGGUUXEPTLV7HIQML2 failed: transaction status NOT_FOUND
- 2026-12-28 16:55: stopped early: horizon 500 for GATMG4URRDDKM7M7I7UJ5DAJR7VFLNVG744FBFTYSGRKXDROYIVB7TXD
- 2026-12-28 17:00: stopped early: horizon 500 for GDI5HF5COQP6LLRADBQR34NR46EYZHVXJQZOV5S3LG2FCMFLGAJ56G7L
- 2026-12-28 17:05: stopped early: horizon 500 for GD76CZTQJYBZUBN3MMC3PCU6UBMBSF4G6R7E7KPVQCJHOQF6J2WAMGR4
- 2026-12-28 17:10: stopped early: horizon 500 for GC4PUGTQGGXJFLJFUW3QX3Z2J6DHLBZJKYAUMRIBD5ELNOELFXFM25ZB
- 2026-12-28 17:15: stopped early: horizon 500 for GB4J654F3P6JBRPJHEQ3SEZIYKUJSBQRC2J44SQRX6JDQPYLBQLMTIAA
- 2026-12-28 17:20: stopped early: horizon 500 for GDLX2BWN77YXW7RZIN5SX3NVFDTC6GRL7BHIURWBHT2VY6VZ2XCF7K4O
- 2026-12-28 17:25: stopped early: horizon 500 for GDO3IO6UVQGEZJ5M2YCM45WNBCNNDCPYHDDRRFJKMOCAF327OFZ7J6DZ
- 2026-12-28 17:30: stopped early: horizon 500 for GCECB3Y7AFEIJWW24YLSPU6AQWXOLG4D3ZJXMXPJLQ3MRAR5EU2TJPLJ
- 2026-12-28 17:35: stopped early: horizon 500 for GAIPM5A437IHYI5LZUASJGHOZETSKG3ODLS4ZR3HSIZ55UFFEN3EHX3D
- 2026-12-28 17:40: stopped early: horizon 500 for GAL4G5OSSRTEMSUJYJTXXMA5VYDPPTPKCNDCSTOJ3FAJAR3VWSTJKPUR
- 2026-12-28 17:45: stopped early: horizon 500 for GDVP25VQZIP4JG5ON4H5UISBPALORFK6WFN6EH2HHEAICXV7VGOFJXXI
- 2026-12-28 17:50: stopped early: horizon 500 for GDURRDUH7WMEOK56PQRBEBY4C662EHNSUR7BFH7BFYBU4TJSMMNOJGCP
- 2026-12-28 17:55: stopped early: horizon 500 for GANSXZTSYZXZTWYBHJIU7YJER5BRQ4BZJGIIAECDS4CVSPCVUD65SPFM
- 2026-12-28 18:00: stopped early: horizon 500 for GBQ67LLPVHUGQJ4L4C65GAE4X3U4VAC35HHQRLW3VWKRUTCACC3LGTO7
- 2026-12-28 18:05: stopped early: horizon 500 for GAN34UVDERVSNWYD35AKL4E5RNPOAQEJWL6FFPHZJUCFCLGCLUMMOQSH
- 2026-12-28 18:10: stopped early: horizon 500 for GDSFWFSP3NMOLF74HNPB3O6UVL33SJSVMI463L2PFDYRPXYG4JV4NDM7
- 2026-12-28 18:15: stopped early: horizon 500 for GCD7OVYVABFNWIMSHD2HV6JGXBLQ6A6XQ4LUYP633CT2ALZ5OLEPYYA4
- 2026-12-28 19:10: stopped early: Funding address GBFC5CMNAJ5MBLE3KX2GZJF3BNVOPO3RDAIAXBDMF2SK3SOOMICTJJJR failed: transaction status NOT_FOUND
- 2026-12-29 19:00: stopped early: Funding address GB62N3VGGM6JLSLOQZV3HORVG4EJ6S75MGFXNFF5PNFKAZNZHNVP7ZFM failed: transaction status NOT_FOUND

## Earlier doors

Why the count started again: [docs/ATTACK-LOG.md](https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/ATTACK-LOG.md#versions-of-the-lock).

**71 rounds** from 2026-12-27 17:00 to 2026-12-27 22:50 UTC, 0 of them disturbed. 0 more never finished. Door `CBRUZ2UIRPVJRWL7LNPVROPX6PTYPRKFW3U5XQN2GEN77CG7OIUJMH6B`, code `31b70f82a398df59484f9b6ee00f681e69fde41764e39f97e17b091045a1d0b6`.

| Attack at the bad price | Pool without the door | Pool with the door, straight past it | Through the door |
|---|---|---|---|
| one loan of 1,000 sUSDC | paid 71 of 71 | paid 0 of 71 | paid 0 of 71 |
| February's three loans in one transaction | paid 71 of 71 | paid 0 of 71 | paid 0 of 71 |
| a flash loan of 1,000 sUSDC that is never paid back | paid 71 of 71 | paid 0 of 71 | paid 0 of 71 |
| 150 of 153 XLM collateral taken out while owing 10 sUSDC | paid 71 of 71 | paid 0 of 71 | paid 0 of 71 |
| the loan again, through the pool's submit_with_allowance | paid 71 of 71 | paid 0 of 71 | the door has no such function |

The pool without the door paid out 996,165 USD, the pool with the door 0 USD.

Normal loans through the door: 213 asked, 213 paid, 0 refused.

The door was closed again after 71 of 71 rounds: the pool's minimum collateral was back at the largest number there is. 0 attacks never reached a ledger after the bad price and are not counted above. The longest pause between two rounds was 5 minutes.

Every round is a line in `logs/`, with every transaction. The rounds of earlier doors have folders of their own. `summary.json` is this count for the site. To count again, run `node scripts/attack-log.ts count` on `main`.
