# Use the price check alone, in your app

**Does your app pay out by a price? There are four ways to ask our rule if the price is fit to use, from a look to a line in your contract.** Only the last one can stop a payment by itself. All are free, need no permission from us, and are not audited.

| Way | What you do | What it can't do |
|---|---|---|
| **Look** | Open the [price page](https://firebreak-stellar.vercel.app/#/price) and type a token or a contract | It says how things are now, and nobody watches afterwards |
| **Ask** | [Fetch one address](#ask) from your site or server | It stops nothing. It depends on our server |
| **Run** | [One command](#run) before a script pays | It stops only your script. The price can change before your payment arrives |
| **Build in** | [One line of Rust](#build-in) in the function that pays out | It runs on the test network only. Your feed must hand out its past prices, and there must be a second source |

Each asks the same rule: a price at most ten minutes old, at least 18 of the 19 before it, no sudden jump, and a second company that shows about the same. [The rule in full](SPEC.md). It misses some attacks and gives false alarms. If every source lies for 95 minutes, it says that all is well.

The first three read Reflector and RedStone on Stellar's main network. For some tokens no second company has a fresh price. Then the answer is "can't judge", which is no verdict on the token.

## Ask

```js
const r = await fetch("https://firebreak-stellar.vercel.app/api/price?asset=XLM");
const a = await r.json();
if (a.verdict !== "ok") throw new Error(a.explanation ?? a.message);
```

`asset` is a name such as `XLM` or `BTC`, or a token's contract address. Any site may ask, without a key. `verdict` has three values:

- `ok`: our check would let the price through now.
- `would_stop`: it has just jumped, or two sources disagree.
- `cannot_judge`: too old, no second source, or the network couldn't be read. If the request itself failed, `error` says why.

Only `ok` means go on. An answer can be a minute old, and `time` says when it was read. After 60 questions in a minute the server can refuse for a minute, with status 429.

## Run

```sh
npx --yes https://firebreak-stellar.vercel.app/firebreak-price-0.1.0.tgz XLM && ./pay.sh
```

You need Node 22 or newer. It asks Stellar's public servers from your computer, not ours, and `./pay.sh` (yours) runs only if the price is fine. It ends with 0 for `ok`, 1 for `would_stop` and 2 for `cannot_judge`. `--json` prints the same fields as the address above. We ran it with npx from an empty folder on [Linux, macOS and Windows](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52378291597). [More](../packages/web/src/cli/README.md)

## Build in

**Test network only, unaudited.**

```rust
let price = firebreak_check::price(&e, &engine, &token);
```

If the price can't be trusted, the whole call fails and nothing is paid. Your app has its own copy of the check, and we can't change it. [What else you need, the commands to start with, and ten things to know first](ANY-APP.md)

## You plan a lending pool

Then test its settings before you open it. Three lines make [GitHub check them on every pull request](TEST-YOUR-POOL.md#check-it-on-every-pull-request). It is a simulation of your settings file, and does not read a pool that is already open.
