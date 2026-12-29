# How the lock works, on one page

The lock (`door` in the code) is the admin of one Blend v2 pool. It keeps the pool's `min_collateral` at the largest number there is, so Blend's own, unchanged pool refuses every request that would leave somebody in debt after a loan or a withdrawal of collateral. The only way past is one Soroban call to the lock, which judges the prices, opens, passes the request on and closes again, all in the borrower's own transaction. Code: [`contracts/firebreak-door/src/lib.rs`](../contracts/firebreak-door/src/lib.rs). The long page: [DOOR.md](DOOR.md).

## One transaction

Line numbers are in `contracts/firebreak-door/src/lib.rs` [as it stood before v3](https://github.com/Dakshhhhh-ops/firebreak/blob/42a3ab28365aa83ca49fded6e15bfabc98fdf27c/contracts/firebreak-door/src/lib.rs), the source of the 28 December lock, unless the note names another file. v3 adds the strict mode and the check of a fill in a crash, which moves the lines below it. `flash_loan` (lines 233-243) runs the same `forward` with the loan's asset added.

```mermaid
sequenceDiagram
    autonumber
    participant B as Borrower (from)
    participant D as The lock
    participant E as Policy engine
    participant F as Feed and second sources
    participant P as Blend pool, unchanged
    Note over P: min_collateral = i128 MAX (CLOSED, line 45)
    B->>D: submit(from, spender, to, requests) lines 215-221
    Note over B,D: AUTH 1: from.require_auth(), and spender's if different, lines 222-225
    D->>P: get_config, get_reserve_list, get_positions(from) lines 558-560
    Note over D: Which assets count: held, asked for, or in an auction (get_auction, line 411), lines 561, 390-420
    Note over D: Only requests in BRINGS [0, 2, 5, 9] and no flash loan: judge nothing, lines 64, 564, 570
    loop every asset that counts, lines 569-594
        D->>E: check(pool, asset) line 458
        E->>F: read the rounds and the second sources (firebreak-policy lib.rs 290-292)
        E-->>D: Check with tripped, reason, refs_used, current
        D->>P: the pool's own oracle: lastprice, decimals, lines 474-479
        D->>F: worst-price build only: prices(records + 1), lines 491-504, 575-579
    end
    alt a price does not pass (judge, lines 455-486)
        D->>P: submit with the pool still CLOSED, line 583
        Note over P: Passes only if it ends without debt
        D-->>B: Done (line 584), or event Refused and Outcome Refused(asset, why), lines 586-592
        Note over B,P: The transaction SUCCEEDS. Nothing was lent.
    else every price passes
        D->>P: update_pool(min_collateral = normal) OPEN, line 596
        Note over D,P: AUTH 2: the lock is the pool's admin and calls as the direct invoker
        D->>P: submit(from, spender, to, requests) line 597
        Note over B,P: AUTH 3: the pool asks for from's signature again. It must cover this nested call (test a_signature_covers_exactly_one_request)
        P->>B: tokens to "to"
        D->>P: update_pool(min_collateral = CLOSED) CLOSED, line 602
        Note over D: After the pool: Unjudged 607-609, FillAlone 610-616, hourly ceiling 617-626 and 638-649, NotCovered 627-632
        D-->>B: Done, line 633
    end
    Note over B,P: A pool error (line 599) or any lock error after line 596 fails the whole transaction. The opening, the payout and the closing are all undone.
```

Three things the diagram makes plain:

- **The price is judged before the pool opens.** The pool is open only between lines 596 and 602, inside one call. Soroban refuses a call back into a contract that is still running, so nothing else can reach the pool while it is open ([DOOR.md](DOOR.md#how-it-works)).
- **A refused price is not a failed transaction.** It returns `Refused`, publishes an event and lends nothing (lines 580-592). What rolls back is everything that fails *after* the pool was opened: the pool's own error, `Unjudged`, `FillAlone`, `OverCeiling`, and `NotCovered` in the default build.
- **The signature covers exactly one request.** The test [`a_signature_covers_exactly_one_request`](../contracts/firebreak-door/src/test/blend.rs) shows it is worth nothing for another amount, another receiver, a second time, or without the pool's call nested inside the lock's.

## The same false price, five ways

The example is [22 February 2026](DETAILS.md#the-incident-22-feb-2026-utc): a false USTRY price of 106.74, refused once by the pool's own price check and accepted when it was published again, then three loans in 217 seconds, $10.87M. "Simulated" means our own pools on Blend's real pool code, not a network.

| | When it acts | What authority it needs | The gap it leaves | Do exits stay open? |
|---|---|---|---|---|
| **Replace the feed** (a guarded feed of two sources, built by us only for [the comparison](WHY-NOT-A-FEED.md)) | When the pool reads a price, in the borrower's transaction: it gives no price | Whoever opens the pool names the feed. A Blend pool keeps its feed, so an open pool can't switch | Simulated February: $0. Both sources wrong for 10 minutes: $11.30M. A silent source stops new liquidations, for 55 to 60 minutes of a silent hour in that test | Deposits, repayments and leaving without debt: yes. Saving a loan in liquidation needs full repayment while there is no price |
| **A monitor that alerts** ([ALERTS.md](ALERTS.md)) | After the round is on the ledger. It looks every 20 seconds, the feed has a round every 5 minutes | None | It moves no money and stops nothing. How fast a person acts on an alert: not measured. On 22 Feb, new loans stopped 71 minutes after the last one | Unchanged |
| **The guardian's asynchronous freeze** ([SPEC.md](SPEC.md)) | In a separate `trigger` transaction, sent by anybody after the bad price | The guardian must be the pool's admin, or own its status-admin contract | Replay: a freeze within 327 s of the first bad round blocks all $10.87M, from 545 s none. Testnet races: a prepared attacker won 26 of 40 one-against-one ([RACE.md](RACE.md)) | Withdrawals and repayments: yes. People in debt can also take collateral out at the false price ([test](HOW-TO-BEAT-FIREBREAK.md#take-money-out-during-a-freeze)). A borrower can't cancel a liquidation of their own loan during a stop |
| **The pool's own limits** (its price check, collateral factors, status) | In the borrower's transaction, at the pool | Already in place. A status change needs the admin, or Blend's backstop rule | The price check refused the false price for one round, then accepted it 5 minutes later. The factors limit each loan against the price, so a false price passes them. Per-hour outflow limit at the pool: not measured | Yes |
| **The lock's synchronous decision** ([DOOR.md](DOOR.md)) | In the borrower's transaction, before the pool pays | The pool's full admin role. At a status-only admin it needs [the switch](SWITCH.md), and collateral can still leave | Simulated February: no loan, but a false liquidation took $40,000 from a sleeping borrower. Both sources wrong for two hours: $1.34M, held by the hourly ceiling | Deposits, repayments, leaving without debt and ending one's own liquidation: yes, at any price. Borrowing, and withdrawing collateral while in debt (also in step with a repayment): no, while a price is refused |

## Reason codes: 7 and 4

Two different numbers, in two contracts.

- **7 is the engine's wire code.** `check` in the policy engine returns `reason` as a `u32`. 0 to 6 are `Reason` in [`firebreak-core/src/decide.rs`](../contracts/firebreak-core/src/decide.rs) (lines 59-69), where only 0 means normal. 7 is added by the engine itself, `NO_REFERENCE` ([`firebreak-policy/src/types.rs`](../contracts/firebreak-policy/src/types.rs) lines 88-89): the price fits its history, the policy has `require_ref` on, and no second source was fresh (`no_reference`, [`firebreak-policy/src/lib.rs`](../contracts/firebreak-policy/src/lib.rs) lines 139-141, set at 293-300). There is one engine build. The emergency stop never shows a 7: its `trigger` fails with `EvidenceUnusable` (error 12) instead (lines 344-348).
- **4 is the lock's reason `NoSecondSource`** (`Why`, lib.rs lines 121-123). The lock copies the 7 as `NO_REFERENCE` (lines 53-54) and turns it into 4. It also gives 4 when the engine says 0 but used no second source, which happens when `require_ref` is off (lines 466-469). Both lock builds, the default with the worst-price rule and `--no-default-features`, have the same `Why` and the same `judge`.
- **Not to be mixed up with:** `Reason` 4 in the core is `ShortHistory`, the lock's error 4 is `AlreadyClosed`, its error 7 is `Unjudged`, and the engine's error 7 is `NotRecovered`.

**In a transaction result.** A refusal is a successful transaction. Its return value is `Outcome::Refused(asset, why)`, which reads as `["Refused", <asset address>, 4]` once decoded ([`scripts/door-lib.ts`](../scripts/door-lib.ts) lines 166-170). The lock also publishes a `Refused` event with `from` and `asset` among its topics and `why` as data (lib.rs lines 139-147, 586-591). Errors are different: they fail the transaction, and Blend's own `parseError` gives the lock's errors wrong names ([DOOR.md](DOOR.md#for-an-app)).

## What is still at risk

- **When the whole history is wrong.** The lock compares the newest price with the rounds before it and with a second source. If whoever controls the first feed fakes all its stored rounds and the second source agrees, the price passes, and the worst-price rule takes its range from those same false rounds (lines 491-504). Then only the hourly ceiling is left, and over many hours it adds up ([WORST-PRICE.md](WORST-PRICE.md#what-it-doesnt-stop)).
- **A real hard move.** A true crash looks like an attack. While the price is refused, people in debt who hold or owe that asset can't borrow more or take collateral out without repaying. With `require_ref` on, that lasts until both sources agree, which can be the same round. With it off, 50 minutes after the first round at the new price ([DOOR.md](DOOR.md#when-a-price-really-crashes)).
- **Liquidations.** Starting one is the pool's own call, at the pool's price, and the lock never sees it. A liquidator who fills and repays in the same request goes through, at any price: Blend lets it past the closed pool because it ends without debt (line 583). A liquidator who keeps the debt goes through the lock. In a real crash it passes when every second source is fresh and agrees with the price; the debt must still be covered at the worst of the last 20 prices, and it counts against the ceiling like a loan. A pushed price that a second source contradicts is refused. The backstop's sales also run straight at the pool.
- **The one owner key.** `give_back(to)` asks no price, no feed and no engine (lines 276-283). One signature from the owner puts the owner's `min_collateral` back at once and offers the pool to any address. The same key raises a ceiling with `set_rule`. There is no upgrade and no call that changes the owner, so a lost key means nobody can take the pool back. Use an account with several signers.
