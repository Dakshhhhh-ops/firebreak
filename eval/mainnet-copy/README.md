# Does a copy of mainnet behave like mainnet?

**58 of 58 real mainnet requests give mainnet's results when replayed. 2 of the first 60 are left out because the state before them could not be read.**

The lock's mainnet tests ([mainnet-copy.yml](../../.github/workflows/mainnet-copy.yml)) run in the SDK's test ledger, loaded with mainnet's entries and code. So we checked that test ledger against mainnet itself. We took the first 60 requests (supply, withdraw, borrow, repay, flash loan) that Fixed v2.1 and BLNT Fixed received after the copy's ledger 66250751, in ledger order with nothing skipped. We replayed each one without the lock, on the state it met. Every replayed request gave what mainnet recorded: success, the value the call returned, and every ledger entry it changed (positions, reserves, token balances), byte for byte.

```sh
cargo test -p firebreak-replay-lab --test mainnet_fidelity -- --nocapture
```

It runs offline from `replays.json` and writes `fidelity.json`, one row for each request.

- **How the state was read.** `fetch.ts` read it once from a public RPC, read-only. Nothing was signed or sent. Each request declares every entry it reads or writes. For an entry the request changed, we took the value that mainnet's own record of it gives from before the change. For any other entry we used the value before its next change, or its value now if it last changed before the request's ledger. Contract code is read by its hash.
- **Left out:** `06e6b233…` and `a55be367…`, two deposits through another contract (`CCSPXH3…`). Each reads an account that changed again later, and the RPC keeps no older copy of that account.
- **A control:** the first withdrawal, replayed one day later than it happened, differs from mainnet in 10 places, because more interest accrues. So the comparison can tell a difference.
- **Limits.** All 60 requests went to Fixed v2.1. In those ledgers (66250752 to 66251100), BLNT Fixed received none. All 60 succeeded on mainnet. A failed request leaves no event, and finding one would mean reading every transaction in the window. Signatures are simulated, as on the copy, so nonces are not compared, and neither is when entries expire. Each request runs on the state from its own ledger, read as described above, not on the archive copy at ledger 66250751. What both share is the test ledger, loaded with mainnet's entries and its code.
