# Example: Firebreak policies for Etherfuse's Blend pool

**Example, not endorsed by Etherfuse.** We have not spoken with them about it. **Made after seeing the holdout, so it is not blind.** The numbers are the frozen ones from `thresholds.json`. [The long version](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/etherfuse-example.md) has the addresses, every table and how to fetch the data again.

**The result is weak evidence.** On the prices this pool really reads, there was no bad print in ten months for Firebreak to catch. It froze once, a false alarm on TESOURO, and it did not react to a TESOURO price that was late for 100 minutes. The large bad prints of that time, USTRY on 22 February included, were on a feed this pool does not read.

```sh
cargo run --locked --release -p firebreak-backfill --bin etherfuse_example > eval/etherfuse-example.json
```

Every number of the replay is in that file. The command runs offline.

**The pool** `CDMAVJPFXPADND3YRL4BSM3AKZWCTFMX27GLLXCML3PD62HEQS5FPVAI`, read at ledger 66130272 (22 Dec 2026), is frozen: status 4, set by its admin on 28 Aug 2026. This example is about what the emergency stop would do once borrowing is on again. It does not say the pool can reopen now. XLM and USDC come from Reflector's external feed. CETES, USTRY and TESOURO come from the issuer feed, `CBWUSO5XZICR4FPKAQ4YDIYNZ2T26QMKUHWOSMPMWTXHFP3SJTAXGNCK`. That is our name for it: its only writer is `GDH3FRHOOWXYXEASH43N2VOVFOPJSVJF3EQFSLBLJYFPHOUAF4N4AETH`, which is also the pool's admin.

**The policies** are the default ones at level 2. Only XLM has a reference, Reflector's Stellar-DEX feed, required, with a limit of 690 bps. The same operators run both Reflector feeds, so they are independent in price sources and not in who signs. The other four have none: RedStone's USTRY price can be 12 hours old, for CETES we had no recorded prices, TESOURO's Stellar-DEX price was itself wrong for days in February, and that feed is quoted in USDC.

## Results on the feeds this pool reads

Holdout, 21 Feb to 21 Dec 2026, about 87,000 rounds per reserve:

| Reserve | Freezes | Bad prints caught | False alarms | Hours frozen | Largest distance from the median |
|---|---|---|---|---|---|
| XLM | 0 | none occurred | 0 | 0 | 990 bps |
| USDC | 0 | none found | 0 | 0 | 11 bps |
| CETES | 0 | none occurred | 0 | 0 | 91 bps |
| USTRY | 0 | none occurred | 0 | 0 | 1 bps |
| TESOURO | 1 | none occurred | **1** | 7.33 | 974 bps |

- **TESOURO, 26 October 2026.** The Stellar-DEX price fell from 0.255 to 0.228, and the pool's feed stayed at 0.255 for 20 more rounds, up to 12.2% too high. **Firebreak missed the late price,** because a price that stands still fits its own median. **Then it froze when the price became right again.** With this pool's factors an attack pays from about 32% too high.
- **XLM without the reference** freezes four times, all false alarms, 29.08 hours in total. With it required: none. No bad XLM print occurred, so this can't show what requiring it costs.

## What if the pool read the Stellar-DEX feed?

It does not. There the same numbers catch the 22 February print of USTRY, and three bad prints of CETES before the holdout. **TESOURO is the bad case:** two false alarms, one of which needs the DAO, in one catch. From 29 January the DEX price sat about 8% too low for 682 rounds and Firebreak did not trip. When it went back up, it tripped and would have stayed frozen until the DAO acted.

## What this does not show

- **It does not show that this pool needed Firebreak.** Its feeds had no sudden wrong price in this data.
- The risk that is left for CETES, USTRY and TESOURO is the one account that writes their feed. The replay says nothing about it.
- XLM and USDC before 19 February 2026 are not covered. Whether a freeze was a false alarm is a hand judgement.
- These policies were never put on-chain. A borrow that lands before the trigger is not stopped.
