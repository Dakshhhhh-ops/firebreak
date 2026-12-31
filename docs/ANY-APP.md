# The price check for any app

**Your contract pays out by a price? One call before the payment makes it fail if the price has just jumped, is too old, or has no second source that agrees.** You need no permission from us, and no pool's owner. It is a library, [`firebreak-check`](../contracts/firebreak-check/src/lib.rs), and your app has its own copy of our [price check](SPEC.md), unchanged.

**Who it is for:** contracts such as vaults, exchanges, futures and token sales. On 28 December 2026 we [counted](WHO-READS-PRICES.md) 116 awake contracts on Stellar's main network that rely on a price feed, and 74 of them are no lending pools. As far as we could read, 46 of the 116 have the feeds that this check needs (point 8 [below](#ten-things-to-know-before-you-build)). They could use it, which doesn't mean that they want to. None of them asked us.

**The limits first.** Nobody outside the project has audited it. It runs on the test network only, in sample contracts of ours. No project uses it.

It costs nothing to try. [Rob two sample vaults](https://firebreak-stellar.vercel.app/#/app) in the browser, without a wallet, or [start your own](#start-your-own) with the free coins of the test network. The code is open (MIT), and you can copy it.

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

Two whole contracts do this. Both are small on purpose and not for real money:

- The [sample vault](../contracts/fixtures/sample-vault/src/lib.rs) lends against a token and counts the security at `low`. No interest, no liquidation.
- The [sample sale](../contracts/fixtures/sample-sale/src/lib.rs) sells a token and counts the buyer's money at `low`. The seller can't stop it.

## Start your own

You need [Rust](https://rustup.rs) with `rustup target add wasm32v1-none` and the [Stellar command line tool](https://developers.stellar.org/docs/tools/cli). In an empty folder, on Linux, macOS or Git Bash:

```sh
commit=1b19c0d2c02008dad84b224f7d9434d86872deac
mkdir -p src
curl -sfo src/lib.rs https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/$commit/contracts/fixtures/sample-vault/src/lib.rs
sed -i.bak '/^#\[cfg(test)\]$/,$d' src/lib.rs   # without our tests, write your own
cat > Cargo.toml <<END
[package]
name = "my-vault"
version = "0.1.0"
edition = "2021"

[lib]
crate-type = ["cdylib"]

[dependencies]
soroban-sdk = "30.0.0"
firebreak-check = { git = "https://github.com/Dakshhhhh-ops/firebreak", rev = "$commit" }

[profile.release]
opt-level = "z"
overflow-checks = true
panic = "abort"
lto = true
END
stellar contract build --out-dir out

stellar keys generate my-vault-tester --network testnet --fund
stellar contract deploy --wasm out/my_vault.wasm --source my-vault-tester --network testnet --alias my-vault -- \
  --collateral CDAVTS6MTVAR44LVVIUBOZAGSANFXH5LUJ5SRUH3OZPTZNDRF3OKXDWE \
  --money CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC \
  --feed CBQITNNCED7EKX3JM6IBPSQTINL6KUNJLFXPPUZEYAUUQBQODJZHN4RD \
  --second CCZI7G4S3BZVVM62WKEKNWQOQINLUQ4K65ASHRVCPITDHJZZD5LIQOHD --checked true
stellar contract invoke --id my-vault --source my-vault-tester --network testnet --send=no -- setup
```

Now a vault of your own is on the test network, with its own copy of the check: its address is `engine` in the last answer. The two feeds are our test feeds, and anybody can make them lie: `stellar contract invoke --id <feed> --source my-vault-tester --network testnet -- stage --bad true`. Then change `src/lib.rs` into what your app does. `overflow-checks` must stay on. [GitHub runs these commands](../.github/workflows/evidence-any-app.yml) in an empty folder.

The fixed commit means that nothing changes under your app unless you change it. On the main network this can't run as it is, because [something is missing there](#what-is-missing-for-the-main-network).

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
8. **Your feed must hand out its past prices** (`prices` in SEP-40), and there must be a second source for the same asset. Without both you can't use this. A feed made for one asset, like RedStone's for BTC or ETH, can't be asked directly: your app would need a small contract in between. On 28 December 2026 we [counted](WHO-READS-PRICES.md): of the 116 contracts, 69 have a feed with past prices every five minutes, and 47 don't. 46 of the 69 also have a second company's price for every token that we could see. When we counted, that second price was fresh enough for all these tokens at 33 of the 46. At the other 13 the check would have refused at that moment. We saw only what can be read from outside, and not whether a team can still change its code.
9. **Whoever sends the transaction pays to keep the copy alive,** up to 30 days ahead with each call. If nobody calls for longer, it is archived, not deleted. Anybody can restore it for a fee, and until then your app pays nothing out.
10. **`tested_rule` has the numbers that we tested,** for feeds with a price every five minutes: at most 7.5% from the median of the 19 prices before, 18 of them there, at most 6.9% from the second source, no price older than ten minutes. With other numbers our tests say nothing about you.

## What a call costs

The same loan at both sample vaults, one after the other, as the test network metered it on 28 December 2026 ([record](../deployments/testnet-any-app.json), `costs`):

| | Takes the newest price | Asks the check | Allowed for one transaction |
|---|---|---|---|
| Instructions | 1.9 million | 6.2 million | 400 million |
| Memory | 2.6 MB | 4.3 MB | 41.9 MB |
| Entries read | 9 | 14 | |
| Fee, in test XLM | 0.0009 | 0.0011 | |

That is for one asset with two light test feeds. `node scripts/any-app.ts cost` repeats it with a new wallet.

A real feed needs more. The same second loan on [a copy of the main network's real feeds](#on-a-copy-of-the-real-feeds) of 27 December 2026, counted by Stellar's test host:

| | Takes the newest price | Asks the check |
|---|---|---|
| Instructions | 2.4 million | 12.0 million |
| Memory | 2.9 MB | 5.6 MB |
| Entries read | 11 | 40 |
| Fee without storage, in XLM | 0.0019 | 0.0026 |

The two tables don't compare line by line. In the second one the signatures are simulated, the tokens are stand-ins of ours, and the fee comes from the test host's price list and not from a network.

## How we tested it

All in [one run on GitHub](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52359594305), and [the workflow](../.github/workflows/evidence-any-app.yml) repeats it.

- **22 tests** of the library inside the two samples, on the source and again on the built file. They cover each error, a false price in both sources, one that fills the window, a silent source, a short dip and a fall that nobody shows.
- **Random calls and prices:** 2,000 cases for each sample, on the built files. A second calculation in the test says what each call has to answer. We found no difference.
- **40 planted mistakes,** 19 in the library, 13 in the vault and 8 in the sale. The tests noticed all 40. [The list](../scripts/mutants/any-app.ts).
- **4 tests on a copy of the real feeds,** in [a later run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52389440907), job `real-feeds`. The next part has the results.
- Not tested: a transaction with two real feeds on any network, and two assets in one app.

### On a copy of the real feeds

The built sample vault runs on a copy of the main network's state of 27 December 2026, 20:11 UTC: the code and the data of Reflector's feed for Stellar's own exchange and of RedStone's contract ([the copy](../eval/second-sources/contracts.json), [the test](../crates/replay-lab/tests/second_sources/any_app.rs)). It lends USDC against XLM. The false prices are written into the copy. Nothing was sent to the main network.

| What happens in the copy | The vault that asks the check |
|---|---|
| Nothing, the real prices | Lends |
| One source is 19% too high or too low, Reflector or RedStone | Refuses, 7302 |
| Reflector was 19% too low for one round, and is right again | **Still refuses honest people** who borrow close to the limit |
| Both sources are 19% too high | Refuses to lend too much for 20 rounds, and still serves honest loans. **From the 21st round on it pays too much** |
| RedStone has written no XLM price for more than ten minutes | Refuses everybody, 7304, until the next one |
| The security is EURC instead of XLM | **Refuses everybody,** 7304 |

The vault that takes the newest price paid too much at the first false high price of Reflector.

What that means for honest people:

- **XLM is refused for a moment now and then.** The rule takes no second price that is older than ten minutes. RedStone writes XLM's after ten minutes at the latest, and then it can be 11 minutes old. From 10 November to 27 December 2026 it was too old at 1.07% of the 13,700 moments that we looked at, one every five minutes. In the last ten of these days it was 1.8%. Before RedStone changed its settings on 9 November it was too old far more often, and it can change them again.
- **EURC doesn't work with `tested_rule` and RedStone.** RedStone writes that price when it has moved by 0.1%, or after 12 hours. In the copy it was two hours old. In the same weeks it was too old at 91% of the moments.
- **After one false low price, honest people near the limit wait.** `low` remembers the false one for 100 minutes after the right price is back, because Reflector hands out 21 prices. Smaller loans go through.

The shares are in [results.json](../eval/second-sources/results.json) (`since_redstones_settings` and `ten_days`, `older_than_pct_of_the_time`, 600 seconds), and `node eval/second-sources/recompute.ts` calculates them again.

### Real feeds on the test network

Our sample vaults there read test feeds that anybody can make lie. **We looked for two real, independent feeds to put in their place, and found no pair that `tested_rule` can use.**

**So we recorded one vault with half of it real** ([record](../deployments/testnet-reflector.json), [script](../scripts/reflector-testnet.ts)): the first source is Reflector's real test-network feed; the second is ours, and we made it lie. On 29 December 2026:

| Loan of 1 test dollar | Our second source | Reflector's price was | Answer | Fee, test XLM |
|---|---|---|---|---|
| [Honest](https://stellar.expert/explorer/testnet/tx/ac41469b414e7f20ed197e64a7e88d703a1600b365938ff88e868fcc7e739e5d), with 100 XLM as security | Agrees with Reflector | 130 s old | Paid | 0.0696, it also stores the new loan for 30 days |
| [The same wallet once more](https://stellar.expert/explorer/testnet/tx/b60a2c451d36596b79a8d939a9c3b61878937d18dbdf745dfdc536d8187d9843) | Ten times too high | 218 s old | **Refused, 7302** | 0.0015 |
| [Again](https://stellar.expert/explorer/testnet/tx/5f3088c973662ff3d6ffcfadb10f3a3606b09f72a93e2d24f48effe9323690bd) | Agrees again | 228 s old | Paid | 0.0016 |

- Reflector's feed knows XLM by the short name `XLM`, and the vault asks for a token by its address. So the vault reads Reflector through [a small contract of ours](../contracts/fixtures/reflector-name/src/lib.rs) that passes on what Reflector answers. It has no owner and one test.
- The lie was ours and in our own source. That shows the check reads Reflector's real prices and refuses when its second source disagrees. It doesn't show that the check catches a lie of Reflector.
- A loan that is sent just as Reflector writes a new round can fail with `storage exceeded_limit`, because its dry run didn't know the new round. That happened to one honest loan in a try before the recorded one. Sent again, it goes through. The script does that, and keeps both tries in the record.
- Our second source can only be honest for a while: its normal price is Reflector's at the start, and the check refuses once XLM moves by more than 6.9%.

From 27 December 2026, 22:29 UTC, for 24 hours. A price counts if it is no older than ten minutes:

| Feed on the test network | Asset | New prices | Longest silence | A price that counts |
|---|---|---|---|---|
| [Reflector](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63), outside prices | XLM, BTC | 288 each | 6 minutes | 100% of the time |
| [RedStone](https://stellar.expert/explorer/testnet/contract/CA7MY6TYNL5Z5H5FYGMN7YWSY3JIZG7LFY3DZ26EEGRBQ2UKTFWHD4ZJ) | XLM | 37 | 145 minutes | 20.6% |
| [Chainlink](https://stellar.expert/explorer/testnet/contract/CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4) | XLM | 26 | 141 minutes | 17.3% |
| Chainlink | BTC | 22 | 263 minutes | 14.5% |
| [RedStone's demo service](https://stellar.expert/explorer/testnet/contract/CD4KFB23CQLJ47RIPESVBTQ444R75M6QVEZULWXHHFYYZT7SS2VGXOPW) | BTC | 942 | 5 minutes | 100% |

- **Reflector would do as the first feed.** It hands out its past prices, and none was missing.
- **RedStone and Chainlink write too seldom there.** A vault with one of them would refuse everybody about four fifths of the time, because the second price is too old. That is no caught lie. For the test network RedStone [set](https://github.com/redstone-finance/redstone-oracles-monorepo/blob/main/packages/relayer-remote-config/main/relayer-manifests-non-evm/stellarTestnetSep40.json) a new price after a move of 0.5% or a day.
- **RedStone's demo service is fast enough, but the check can't ask it.** It has neither the functions of SEP-40 nor Chainlink's. Your app would need a small contract in between, and we haven't built one.
- **DIA and Band:** at the addresses in [Stellar's list](https://developers.stellar.org/docs/data/oracles/oracle-providers) there was no contract on the test network when we looked.

`node scripts/testnet-feeds.ts` calculates the table from [the times we read](../eval/testnet-feeds.json), and with `read` it reads the last 24 hours again.

## What is missing for the main network

1. **An audit.** Nobody outside the project has checked this code, and we have no price for an audit. It comes before everything else here.
2. **One file on the network:** the code of the check, [`firebreak_policy.wasm`](../deployments/wasm/firebreak_policy.wasm), 34,748 bytes, sha256 `52e56b1268d4677697d0d3d15fedf25517358d7c953ed31d5003216508642ec5`. On 28 December 2026 it wasn't there (ledger 66,240,256). Anybody could upload it, once for all apps, and nobody has to trust who did: `own_engine` asks for exactly this hash.
3. **The fee for that:** the network would ask for 48.5 XLM and keep about 42, by a [dry run](../eval/install-costs.json) that signed and sent nothing. It pays for the first 120 days of storage. After that the code costs about 128 XLM a year, at the storage price of the test network. Your own contract's code comes on top.

The library and `tested_rule` name no network and no address of the test network. The sample vault asks both feeds for a token by its address. Reflector's feed of outside prices uses short names instead, so an app that wants that one passes its own names to `tested_rule`.

The check itself is the file that the lock uses, `52e56b1268d4677697d0d3d15fedf25517358d7c953ed31d5003216508642ec5`. Its tests are in [VERIFICATION.md](VERIFICATION.md).
