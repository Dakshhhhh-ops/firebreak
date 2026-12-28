# What counts, written before we counted who lends again

In February 2026 somebody emptied the lending pool YieldBlox, and five days later its lenders were paid back. We want to know how many of them lend on Blend-type pools today. Whoever writes the definition after seeing the answer can pick the answer. So this file went public first.

**What we knew when we wrote it.** We had added up the public list of payments: how many accounts, how much each got. We had read which pools exist, when they opened and how much is in them. We had looked at the position of one account, the attacker's, which is not on the list, to learn how the ledger shows an old entry. We had not looked at the position of any lender.

## 1. Who

- **A lender** is an account in the column `account` of the three logs of 27 February 2026 in [the public list](https://github.com/script3/yieldblox-incident-remediation/tree/269e7014b0c9a5757f242082855dd8e76a5e735e/logs), so one that was paid at least once. The same account in two currencies counts once.
- An account is not a person. One person can have several. An address that starts with C is a contract, for example a savings vault with many people behind it. We count those apart.
- Accounts whose loss was too small to be paid are not lenders here. We say how many there were.
- The payments of 20 March went to the pool's insurers, not to its lenders. They are left out.
- We leave out the attacker's account and the account that paid, if they are on the list. We leave out no other account, unless a public source names it as the pool team's own. We say how many we left out.

## 2. Where

The 15 opened pools of [our census](../../packages/census/src/demand.ts), on Blend v2 and its forks, without the one that a script opens and closes by the clock. No other lending protocol.

## 3. What counts as lending

For each lender and each pool we read one entry of the ledger, the lender's position. What counts is everything put in, as a plain deposit or as collateral, with interest. Debt is not taken off. The value is in dollars at the pool's own price feed.

- **$1 or more** is a position.
- **Below $1** is dust, and counted apart.
- **An asset without a price** is counted apart, if nothing else makes the position reach $1.
- **An archived entry** is one that nobody touched for months. The ledger puts it aside, but the money is still there. The server returns it with a mark. It counts like the others, and we say how many there are.
- **No entry** means that the account never used that pool.

## 4. The answers

- **Lends today:** a position in any of the 15 pools.
- **Lends again, the main number:** a position in a pool other than YieldBlox, whose entry was last written after the last payment (ledger 61,426,606, 27 February 2026, 19:08 UTC). It is an upper limit: the last write can also be a withdrawal of a part, or somebody else's act.
- Apart from these: positions only in YieldBlox itself, positions elsewhere that nobody touched since the payment, and positions in pools that opened after the payment. The last ones can only be a new decision.

Each as a share of all lenders. The main number also for those who were paid $100 or more, and also if we look at the address that got the payment where that is another one than the lender.

## 5. What we will say

- **Half or more lend again:** "Most of them lend there again." Then the attack didn't keep most lenders away, and we may not write that lenders left.
- **Less than a fifth:** "Few of them lend there today." We don't know why, and we may not write that the attack drove them away.
- **In between:** the number, and neither word.

We publish the result whatever it is. The result file holds counts only, no address.
