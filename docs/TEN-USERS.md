# Ten simulated users at once

If ten people use a pool with the [price door](DOOR.md) at the same time for hours, does everybody get the right answer, and does everybody get their money back?

These are simulated users. We run all ten, on Stellar's test network. It is a test, not proof that anybody wants this. The rules were on GitHub before the runs: [eval/ten-users/RULES.md](../eval/ten-users/RULES.md).

**The two long runs of four hours are running now.** This page gets their numbers when they end, whatever they are. Until then, here are the two short runs of 50 minutes.

| | `short` | `short-2` |
|---|---|---|
| `require_ref`: a price passes as soon as the second source agrees | off | on |
| Honest calls refused while both prices were right | **63** | **0** |
| Paid while both sources were wrong, at real prices | $0 (a price ten times too low) | **$2,162** (a price a hundred times too high) |
| Calls on the ledger | 2,600 | 2,424 |
| Calls that our second program foresaw wrongly | 5, all our mistake | 0 |
| Looks at all books, and differences | 11, none | 11, none |
| Still inside at the end | nobody | nobody |

Count it again: `node scripts/ten-users.ts count`. Try it yourself: `node scripts/ten-users.ts try`, about two minutes, with new wallets and no key.
