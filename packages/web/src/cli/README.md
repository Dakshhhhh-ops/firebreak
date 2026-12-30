# firebreak-price

Is this price on Stellar's main network fit to use now? One command, nothing to install, no key and no account.

```sh
npx https://firebreak-stellar.vercel.app/firebreak-price-0.1.1.tgz XLM
```

Give it token contract addresses (`C...`) or names such as `XLM`, `USDC`, `EURC`, `BTC` or `EUR`. It needs Node 22 or newer. It reads Reflector's last prices and, if there is one, RedStone's price of the same token, from public Stellar servers. Nothing is sent to us.

| It ends with | Meaning                                                                                                                    |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- |
| 0            | Our check would let every price through now                                                                                |
| 1            | At least one price jumped, or two sources disagree about it. Our check would refuse it                                     |
| 2            | No such price, but one could not be judged or read, or the command was wrong. Our check refuses then too, so don't pay out |

So a script can stop before it pays:

```sh
npx --yes https://firebreak-stellar.vercel.app/firebreak-price-0.1.1.tgz XLM && ./pay.sh
```

`--json` prints one object per line.

**What it isn't:** a guard. The price can change between this answer and your payment. In a contract, use [the check itself](https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/ANY-APP.md). The rule misses some attacks and gives false alarms. If every source lies for 95 minutes, it says ok. Unaudited.

[The code](https://github.com/Dakshhhhh-ops/firebreak/tree/main/packages/web/src/cli) · MIT
