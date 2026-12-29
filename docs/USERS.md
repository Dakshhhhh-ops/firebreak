# Users

**0 outside users.** No pool, app or team outside ours uses the lock, the switch or the check, on the main network or on the test network. Nobody has asked us for it or agreed to install it.

## Accounts outside our records that called our test contracts

**Unknown, not demand.** We don't count any of them as a user.

- **The site makes a new account for every visitor.** The steal page and the other pages with "no wallet" create a throwaway key in the browser and fund it with the test network's Friendbot ([`chain.ts`](../packages/web/src/lib/chain.ts), [`own.ts`](../packages/web/src/lib/own.ts)). So every press by a judge, by a stranger or by [our own robot visitors](../scripts/ten-visitors/README.md) comes from a fresh account that is in none of our records. These accounts can't be told apart, and a press on a demo is not a use.
- **The accounts in our records** are the 24 in [deployments/](../deployments), all ours.
- **We have no complete list of the others.** Horizon, the public Stellar API, doesn't list the calls to a contract. On 29 December 2026 we tried the explorer's filter by contract for our nine main test contracts: its answers were the same for all nine, so we don't trust them, and we print no list from them. Until such a list exists, this page says only what is above.
