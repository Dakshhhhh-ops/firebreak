# Attack log, version 1 of the door

This count is final. The log started again with version 2 of the door, because version 1 could keep a borrower from ending the liquidation of their own loan while it refused a price. Version 2 has other code, so it has new pools and a count of its own. [What changed and what did not](https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/ATTACK-LOG.md#versions-of-the-door).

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

- Test network, invented prices, our own pools, a contract nobody has audited.
- There are two pairs of pools from the same script, with the same door code: the log attacks only its own (deployments/archive/door-version-1/testnet-attack.json), because a round rewrites the prices and would spoil the attack of a visitor on the other (deployments/archive/door-version-1/testnet-door.json).
- usd is everything the pools paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.
- Not attacked here, because it gets through or is not covered: liquidations, both price sources wrong at once, and a slow climb of the price. See docs/DOOR.md.

Every round is a line in `logs/`, with every transaction. `summary.json` is this count.
