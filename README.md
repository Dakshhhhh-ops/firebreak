# Attack log

The same attack on two equal pools about every five minutes, one of them with the price door. The rules were written before the first round: [docs/ATTACK-LOG.md](https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/ATTACK-LOG.md). The log ends on 2027-01-12 20:00 UTC.

**56 rounds** from 2026-12-27 17:00 to 2026-12-27 21:35 UTC, 0 of them disturbed. 0 more never finished. Door `CBRUZ2UIRPVJRWL7LNPVROPX6PTYPRKFW3U5XQN2GEN77CG7OIUJMH6B`, code `31b70f82a398df59484f9b6ee00f681e69fde41764e39f97e17b091045a1d0b6`.

| Attack at the bad price | Pool without the door | Pool with the door, straight past it | Through the door |
|---|---|---|---|
| one loan of 1,000 sUSDC | paid 56 of 56 | paid 0 of 56 | paid 0 of 56 |
| February's three loans in one transaction | paid 56 of 56 | paid 0 of 56 | paid 0 of 56 |
| a flash loan of 1,000 sUSDC that is never paid back | paid 56 of 56 | paid 0 of 56 | paid 0 of 56 |
| 150 of 153 XLM collateral taken out while owing 10 sUSDC | paid 56 of 56 | paid 0 of 56 | paid 0 of 56 |
| the loan again, through the pool's submit_with_allowance | paid 56 of 56 | paid 0 of 56 | the door has no such function |

The pool without the door paid out 785,707 USD, the pool with the door 0 USD.

Normal loans through the door: 168 asked, 168 paid, 0 refused.

The door was closed again after 56 of 56 rounds: the pool's minimum collateral was back at the largest number there is. 0 attacks never reached a ledger after the bad price and are not counted above. The longest pause between two rounds was 5 minutes.

- Test network, invented prices, our own pools, a contract nobody has audited.
- There are two pairs of pools from the same script, with the same door code: the log attacks only its own (deployments/testnet-attack.json), because a round rewrites the prices and would spoil the attack of a visitor on the other (deployments/testnet-door.json).
- usd is everything the pools paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- Not attacked here, because it gets through or is not covered: liquidations, both price sources wrong at once, and a slow climb of the price. See docs/DOOR.md.

Every round is a line in `logs/`, with every transaction. `summary.json` is this count for the site. To count again, run `node scripts/attack-log.ts count` on `main`.
