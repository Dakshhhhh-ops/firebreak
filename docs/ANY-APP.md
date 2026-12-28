# The price check for any app

**Your contract pays out by a price? One call before the payment makes it fail if the price has just jumped, is too old, or has no second source that agrees.** You need no permission from us, and no pool's owner. It is a library, [`firebreak-check`](../contracts/firebreak-check/src/lib.rs), and your app has its own copy of our [price check](SPEC.md), unchanged.

**The limits first.** Nobody outside the project has audited it. It runs on the test network only, in two sample vaults of ours. No project uses it, and nobody has asked for it.

[Rob both vaults yourself](https://firebreak-stellar.vercel.app/#/app), in the browser, without a wallet.

## What you add

In the function that pays out:

```rust
let price = firebreak_check::price(&e, &engine, &token);
```

It returns `now`, `low` and `high` of the last 20 prices, and `decimals`. If something is wrong the whole call fails, and nothing has happened. Count security at `low` and debt at `high`.

Once, in your constructor:

```rust
let engine = firebreak_check::own_engine(&e);
let rule = firebreak_check::tested_rule(&e, feed, name, second);
firebreak_check::set_rule(&e, &engine, &token, &rule);
```

The [sample vault](../contracts/fixtures/sample-vault/src/lib.rs) is a whole contract that does this. It is small on purpose and not for real money: no interest, no liquidation.

| Error | Meaning |
|---|---|
| 7301 `NoRule` | The app has set no rule for this asset |
| 7302 `Abnormal` | The price has just jumped, or the second source shows another one |
| 7303 `CannotJudge` | The feed is silent, its price is too old, or earlier prices are missing |
| 7304 `NoSecondSource` | No second source has a fresh price |
| 7305 `EngineFailed` | The copy of the check didn't answer, for example because it is archived |

If both sources jump together, there is no error. Then `now` is the new price, and `low` still remembers the old ones.

## Ten things to know before you build

1. **A silent source is a refusal,** never an old price. That goes for the second source too. No setting of the rule turns it off.
2. **Your app owns its copy.** Only the owner can write rules. Keep the address of your copy, and never take one that a caller brings along.
3. **A rule that nobody can change can't be repaired either.** If the feed ends, the sample vault never lends again. So paying back and leaving must need no price. If your app should be able to change its rule, that is up to your code, and then whoever may do it is trusted.
4. **`low` is for paying out, never for liquidations.** A short dip that is over stays in it for 95 minutes and would sell honest people out.
5. **A refusal also means that you have no checked price to liquidate with,** for as long as it lasts. That can leave bad debt.
6. **It can be beaten.** If every source lies long enough, `low` is false too. With a complete history that takes 20 false rounds, 95 minutes after the first, and 21 on a Reflector feed. If rounds were missing before, it can be the 19th.
7. **Two more things get through:** a slow climb of every source, and a real fall that no source shows. [More in the page about the lock's rule](WORST-PRICE.md#what-it-doesnt-stop).
8. **Your feed must hand out its past prices** (`prices` in SEP-40), and there must be a second source for the same asset. Without both you can't use this. How many apps on Stellar have both: not counted.
9. **Whoever sends the transaction pays to keep the copy alive,** up to 30 days ahead with each call. If nobody calls for longer, it is archived, not deleted. Anybody can restore it for a fee, and until then your app pays nothing out.
10. **`tested_rule` has the numbers that we tested,** for feeds with a price every five minutes: at most 7.5% from the median of the 19 prices before, 18 of them there, at most 6.9% from the second source, no price older than ten minutes. With other numbers our tests say nothing about you.

## How we tested it

All in [one run on GitHub](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52345020288), and [the workflow](../.github/workflows/any-app.yml) repeats it.

- **14 tests** of the library inside the sample vault, on the source and again on the built file. They cover each error, a false price in both sources, one that fills the window, a silent source, a short dip and a fall that nobody shows.
- **Random calls and prices:** 2,000 cases of up to 80 steps on the built file. A second calculation in the test says what each call has to answer. We found no difference.
- **32 planted mistakes,** 19 in the library and 13 in the vault. The tests noticed all 32. [The list](../scripts/mutants/any-app.ts).
- Not tested: a real price feed, a second app, two assets in one app, and what a call costs.

The check itself is the file that the lock uses, `52e56b1268d4677697d0d3d15fedf25517358d7c953ed31d5003216508642ec5`. Its tests are in [VERIFICATION.md](VERIFICATION.md).
