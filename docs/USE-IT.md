# Use the price check alone, in your app

**Does your app pay out based on a price? There are four ways to ask our rule whether that price is safe to use, from a quick look to one line in your contract.** Only the last one can stop a payment by itself. All four are free, need no permission from us, and are not audited.

| Way | What you do | What it can't do |
|---|---|---|
| **Look** | Open the [price page](https://firebreak-stellar.vercel.app/#/price) and type a token or a contract | It shows the state right now. Nobody keeps watching afterwards |
| **Ask** | [Fetch one address](#ask) from your site or server | It stops nothing, and it depends on our server |
| **Run** | [One command](#run) before a script pays | It can stop only your script. The price can change before your payment lands |
| **Build in** | [One line of Rust](#build-in) in the function that pays out | It runs on the test network only. Your feed must hand out its past prices, and there must be a second source |

All four ask the same rule. The price must be at most ten minutes old, at least 18 of the 19 prices before it must be there, it must not jump suddenly, and a second company must show about the same price. [The rule in full](SPEC.md). The rule misses some attacks and gives some false alarms. If every source lies for 95 minutes, it says that all is well.

The first three read Reflector and RedStone on Stellar's main network. For some tokens no second company has a fresh price. Then the answer is "can't judge", which says nothing good or bad about the token.

## Ask

```js
const r = await fetch("https://firebreak-stellar.vercel.app/api/price?asset=XLM");
const a = await r.json();
if (a.verdict !== "ok") throw new Error(a.explanation ?? a.message);
```

`asset` is a name such as `XLM` or `BTC`, or a token's contract address. Any site may ask, without a key. `verdict` has three values:

- `ok`: our check would accept the price right now.
- `would_stop`: it has just jumped, or two sources disagree.
- `cannot_judge`: the price is too old, there is no second source, or the network could not be read. If the request itself failed, `error` says why.

Only `ok` means go ahead. An answer can be up to a minute old, and `time` says when it was read. After 60 requests in one minute, the server may refuse requests for a minute, with status 429.

## Run

```sh
npx --yes https://firebreak-stellar.vercel.app/firebreak-price-0.1.1.tgz XLM && ./pay.sh
```

You need Node 22 or newer. It asks Stellar's public servers directly from your computer, not through ours. Your `./pay.sh` runs only if the price passes. The exit code is 0 for `ok`, 1 for `would_stop` and 2 for `cannot_judge`. `--json` prints the same fields as the address above. We ran it with npx from an empty folder on [Linux, macOS and Windows](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52378291597). [More](../packages/web/src/cli/README.md)

## Build in

**Test network only, unaudited.**

```rust
let price = firebreak_check::price(&e, &engine, &token);
```

If the price can't be trusted, the whole call fails and nothing is paid. Your app holds its own copy of the check, so we can't change it. [What else you need, the commands to start with, and ten things to know first](ANY-APP.md)

## You plan a lending pool

Then test its settings before you open it. With three lines, [GitHub checks them on every pull request](TEST-YOUR-POOL.md#check-it-on-every-pull-request). The check simulates your settings file. It does not read a pool that is already open.
