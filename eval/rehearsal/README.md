# The lock on copies of two real pools

Two pools on Blend's code lend money today: Fixed v2.1 and BLNT Fixed. Here the lock goes in at a copy of each, works through ten days of their real loans, and comes out again. **The copies run on a test machine, and every signature is simulated. Neither pool's team had a part in this, and neither has agreed to anything.** Nothing was sent to the main network.

One command repeats it, offline (Rust 1.100.1):

```sh
cargo run --locked --release -p firebreak-replay-lab --bin rehearsal
```

It writes `results.json`. [The program](../../crates/replay-lab/src/bin/rehearsal.rs) stops when one of these rules is broken, and [GitHub's machine](../../.github/workflows/rehearsal.yml) runs it on every change.

## Rules, written before the copies of 28 December were made

Without the lock every loan must end as on the main network, to the last digit. With it, a loan that goes through ends the same way and a refused one changes nothing. A price a hundred times too high must be refused, by the lock and by the pool itself. Deposits, repayments, withdrawals and liquidations stay as they were, and so does every setting after the lock comes out. No loan may need more than one transaction may use. The program stops when one of these is broken. All of it runs twice, with the closed pool on ice (status 2) and frozen (status 4).

Three more were added at 01:27 UTC on 28 December, before the runs with other ceilings: loans repaid at once are counted apart, all three ceilings are published even if one looks bad, and the ceiling is tried with every price source lying at once. [All eleven, word for word](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/rehearsal/README.md#rules-written-before-the-copies-of-28-december-were-made).

## The ceiling, and what these runs don't show

- **Two pools, ten days.** At BLNT Fixed one account borrowed six times in nine minutes, together 16% of the EURC deposits. That is more than the pool in our copy could still lend in EURC, so a ceiling that lets all of it through would limit nothing there.
- **A refused loan is not lost.** The ceiling is free again after one to two hours. At 5% that account would have needed about six hours, and the 11 million USDC at Fixed v2.1 eight slices over about 14 hours.
- **With "the pool's own limit on lending"** Blend refuses the loan (error 1207), because too much of the asset would be lent out. That limit moves every day: when more money lies free in a pool, the ceiling is what counts. So a ceiling should be smaller than what the pool still has to lend.
- **The ceiling is per hour, and it counts each asset apart.** Whoever keeps every source wrong for longer gets it again about every two hours.
- **It doesn't count collateral that people in debt take straight out of these pools.** [That stays open](../../docs/DOOR.md#what-the-switch-leaves-open) at any ceiling, and needs one false price and not two.
- 11 of the 79 loans that stayed open at Fixed v2.1 were flash loans that left 37 XLM of debt in all. All 11 went through.

## The files

- `fixed-v2.1.json` and `blnt-fixed.json`: public ledger entries, all from one ledger. The pool, its admin contract, the backstop, the price contracts and the tokens, with code and data. No lender or borrower is in them, and a made-up address stands for the owner of the admin contract.
- `results.json`: the runs with 5% under `closed_status_2` and `closed_status_4`, all three ceilings under `ceilings`.
- `loans.jsonl`: the 842 requests with a new loan at these two pools from 17 to 27 December, out of [these 912](../real-loans/README.md). Each has the borrower's position, the pool's books and its tokens before and after, from the public record of the transaction.
- `policies.json`: what the lock checks for each asset. Reflector's newest price against the 19 before it, and against RedStone or Chainlink.
- `fetch.py`: made the copies and the loans. It reads public servers and records, needs no key and sends nothing.

## What is not as on the main network

- **Signatures, owner and borrowers are made up.** A made-up borrower starts with the position that the real one had.
- **Prices after the copy.** The program writes the rounds that Reflector and RedStone had at the time of each loan, moved by whole hours. Chainlink's are too old by then and don't count.
- **The pool's books are put back to the real ones before each loan.** So nothing that other people did between two loans is missing, but no loan follows from the one before.
- **The rest of a borrower's transaction is left out,** for example a trade with the borrowed money. Many loans came through somebody else's contract. Such a contract would have to call the lock.
- **The counts of work are close, not exact.** For one loan of the 842 the program counted 0.6 MB more memory than the network did for the whole transaction. The limit is 41.9 MB.

## Licences

The two copies hold compiled contracts of others, under their licences and not ours:

- Blend v2's pool and backstop, the pools' admin contract, Reflector's feed and the pools' price contract: MIT, [text and names](LICENSE-mit.txt). Blend's were built before, under AGPL-3.0.
- BLNT V3's pool and backstop ([source](https://github.com/BLNT-Protocol/blnt-contracts-v3/tree/5d055ca89afc9ed443d36b7ad34e3de59b487764)) and Comet's token pool ([source](https://github.com/CometDEX/comet-contracts-v1/tree/b3a2d827ed6c158341f8e67ea91eb3b0395d3871)): AGPL-3.0, [text](../../vendor/blnt-v3/LICENSE).
- RedStone's price contracts: Business Source License 1.1, [text](../second-sources/LICENSE-redstone.txt). Chainlink's: the same licence, [text](../second-sources/LICENSE-chainlink.txt).
