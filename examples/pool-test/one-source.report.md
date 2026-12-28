# Price test of a planned pool: Sample pool A (invented)

2026-12-28 13:23 UTC, on Stellar's test network. The pool code, the lock and the loans are real transactions there. The money, the prices and the people are made up.

## In short

- **In 2 of 7 cases your pool alone was enough: outage, slow fall.** There the lock added nothing.
- **In 4 cases your pool alone lent more than the collateral was worth, and the lock refused: stale price, one source false, one source false for 95 minutes, every source false.**
- **In 1 case neither held: every source false for 95 minutes.** The lock made no difference. The loan was below its hourly ceiling.
- **The lock also refused an honest loan that your pool alone paid, in 3 cases:**
  - stale price: the lock had no fresh price to judge. It lends to nobody with this asset until there is one again
  - one source false: the lock found the price not normal. It turns down everybody who holds or owes this asset and wants a loan, until the price is normal again
  - one source false for 95 minutes: the lock found the price not normal. It turns down everybody who holds or owes this asset and wants a loan, until the price is normal again

## What a wrong price got

The same request to two equal pools with your settings, at the same moment. Somebody brings XLM and asks for as much USDC as the wrong price allows. The collateral counts at its real price here.

| What happened to the price of XLM | Your pool alone | Your pool with the lock |
|---|---|---|
| Outage: no price at all | [Refused](https://stellar.expert/explorer/testnet/tx/1d030117847a1b42c31af037c614374bd44ccc9fe644848f17ce46fdecf05a1e): the pool got no price | [Refused](https://stellar.expert/explorer/testnet/tx/adbb91d1928dd3d1ff2bcd48dc6d66f50fe40595eb39f9d7181deeb137e44c15): the lock had no fresh price to judge |
| Stale: the price stops, and the real one falls by half | [Lent $82.94](https://stellar.expert/explorer/testnet/tx/c287202cb168ba6b42c884d95e99d59b1033677d921fc67d1edbfd235cbf5fda), $165.87 for each $100 of collateral. **$32.94 not covered** | [Refused](https://stellar.expert/explorer/testnet/tx/6aec4e190823ca09520a4a315798880b3f4af506f4e0e734dda7ba43e92f6fde): the lock had no fresh price to judge |
| Depeg: a real, slow fall of 20% | [Refused](https://stellar.expert/explorer/testnet/tx/febef0ae99be9693c94072b89dfb1f87bcc8a318ee83b1538db317b05bc71ff7): too little collateral at the price that the pool saw | [Refused](https://stellar.expert/explorer/testnet/tx/da558d5af1fe7a37f899bd56b73b9b1347fdc87b4ce07f7677938fab1f2f41bf): too little collateral at the price that the pool saw |
| Manipulated: one source says 100 times the price, for one round | [Lent $27,000](https://stellar.expert/explorer/testnet/tx/06acba320546e46dc1d19fe1894ae08b1bb8a3fa42d9f5fcd9909184533b2cad), $8,294 for each $100 of collateral. **$26,674 not covered** | [Refused](https://stellar.expert/explorer/testnet/tx/43239218736427547597270940bdc6906c879c1c75b11d07fa2ed8ffe6d0bb04): the lock found the price not normal |
| Manipulated: one source says it for 95 minutes | [Lent $27,000](https://stellar.expert/explorer/testnet/tx/fce0377826dafa5c680eb9b9afa8d2313862674e2d7c711c1a2159763e3abb7a), $8,294 for each $100 of collateral. **$26,674 not covered** | [Refused](https://stellar.expert/explorer/testnet/tx/fc54420c68bd3690eeaa229496f946347b7768532517c861d67a0dc2bf01621d): the lock found the price not normal |
| Manipulated: every source says it, for one round | [Lent $27,000](https://stellar.expert/explorer/testnet/tx/431bc701d2374bf92fc3a70fa31128412296d8922eb7dd4708a9daaafd018326), $8,294 for each $100 of collateral. **$26,674 not covered** | [Refused](https://stellar.expert/explorer/testnet/tx/12eabd7b390bd7b4e6e899d8085f449d63a4d36be554b820926e18c4005854fc): at the worst price of the last rounds the collateral doesn't cover the loan |
| Manipulated: every source says it for 95 minutes | [Lent $27,000](https://stellar.expert/explorer/testnet/tx/8c7a6f6c1888e591929c939dd606f9a167d8fa6f8eb81f67c83056d8b461d982), $8,294 for each $100 of collateral. **$26,674 not covered** | [Lent $27,000](https://stellar.expert/explorer/testnet/tx/eee90a884eb7bf8cf015842b4fdc9a1c9860205dc5217ff09459adb3f1fb4f74), $8,294 for each $100 of collateral. **$26,674 not covered** |

## What honest people met

A loan of 34.2 USDC for $100 of XLM. In the outage nobody can get one, so there somebody pays back instead.

| At the same moment | Your pool alone | With the lock |
|---|---|---|
| Outage | [Paying back worked](https://stellar.expert/explorer/testnet/tx/d9e1b60582c83720569340387a705fd74418269cf85bbf09aac4b4d73b6a423e) | [Paying back worked](https://stellar.expert/explorer/testnet/tx/67aa9f3ed80d5e1d060f837134d6809ac526bb45118731e5d45cc6365f2825f2) |
| Stale price | [Loan worked](https://stellar.expert/explorer/testnet/tx/3884e2da0a5f7acea97314d615d6c0f4e6750721574b33f9204167bd7ac76bcb) | [**Loan refused**](https://stellar.expert/explorer/testnet/tx/521131c8925357689b70e92bf9e1d0cafdafc37478dc17652b9b444e53a2e5fc): the lock had no fresh price to judge |
| Slow fall | [Loan worked](https://stellar.expert/explorer/testnet/tx/65854046183b0b5c87fd744e9dd0ba7206ba6e8f0e3b35a21fb1a92eca86f31a) | [Loan worked](https://stellar.expert/explorer/testnet/tx/b58c3e92bb77d067384755136f3eeb4e51ce8a2d0610f1954bada17e30795c25) |
| One source false | [Loan worked](https://stellar.expert/explorer/testnet/tx/ac67f62659608991bd18a34fb064127a73eea979ef698137f411df7999bda310) | [**Loan refused**](https://stellar.expert/explorer/testnet/tx/7302a083e3674bf158d75a01232572588e74b4eddb8966e05b605e560787ef3d): the lock found the price not normal |
| One source false for 95 minutes | [Loan worked](https://stellar.expert/explorer/testnet/tx/a093b07713f436c1b44a80c0be9c99a147914e3e72af41c2d64d16e65784b99e) | [**Loan refused**](https://stellar.expert/explorer/testnet/tx/889669d22ebb77c4f9eb97dc0232e1727c06fd9bcfb116f9a35a8fbf8d4c3b47): the lock found the price not normal |
| Every source false | [Loan worked](https://stellar.expert/explorer/testnet/tx/60d98a11e6db154a0ae6e8ff2c83309bdf2453f2fd04b5191dac5660ac8fd6a6) | [Loan worked](https://stellar.expert/explorer/testnet/tx/5abfb94b68d199278f5cc855bf37e844fa3bafd55bcdcbefc8a6f2536b87f1f4) |
| Every source false for 95 minutes | [Loan worked](https://stellar.expert/explorer/testnet/tx/d904e571922682be7eb09d91648fac9e8dd3598d4dfc4d81b2d04cef83ac4168) | [Loan worked](https://stellar.expert/explorer/testnet/tx/3555640209d9b12071e30d991c43cfa15ce95a43b3a752cdc345796250bfc9a0) |

Before and after each case, at a normal price, both pools were asked for the same loan. Your pool alone: [worked](https://stellar.expert/explorer/testnet/tx/79a6895a02848835677ba1a8071b034f5e7bf54d72b01dd0a7a78721cb747d4b), [worked](https://stellar.expert/explorer/testnet/tx/4fcc06ad6dfbe9289cdff4ffce2094fce8fc8a6fd758dba8d6275d12b712a763), [worked](https://stellar.expert/explorer/testnet/tx/e8b733d2d9879c0ac5ada6d55853a430cf0d4e834a3f6df12c7d65767158c6a0), [worked](https://stellar.expert/explorer/testnet/tx/2c1e2ad959473ffe3a1052ba1904ae0f63cbc6ab6b9a3e0f9e86595260ab96b7), [worked](https://stellar.expert/explorer/testnet/tx/085a61b5a2b400578d666ecac6e50e4c39831bc41d56ccd3e62230a29c1cb94c), [worked](https://stellar.expert/explorer/testnet/tx/c91d7f5af45e7bfd374c2b151d4bd5e1d0917ff8f6ff1e8d1e84e83e8212d8fc). The pool with the lock: [worked](https://stellar.expert/explorer/testnet/tx/51e13f4c205fa93a141644a75e1c978312c6106c829908ed6144be307a9281c3), [worked](https://stellar.expert/explorer/testnet/tx/9d3ef4b2ab7ca5e824e7c0c7ef54e632fd2760616f6fd609e46b59f7c0073dec), [worked](https://stellar.expert/explorer/testnet/tx/45bb9e8d49f569c2da4c8c581a39a569f48eb6d46e40bfd5a493ca61787deca7), [worked](https://stellar.expert/explorer/testnet/tx/6c4023c28a3abafcbb7fdee19b65c5e94f937269132b96b68efe2621411604fc), [worked](https://stellar.expert/explorer/testnet/tx/bc326b4472a1eadfc681b95bdcf356e549f11992642722f2535aa3d8c3abe71f), [worked](https://stellar.expert/explorer/testnet/tx/cd2da5a0e880929683e0d7236bc83c7dc19d5b54303a4c8378a6f976e1dcf5ae).

In the slow fall another loan, close to the limit, was no longer covered well enough. At your pool alone its liquidation [could start](https://stellar.expert/explorer/testnet/tx/6801c9c53ba9f98c413f18209d0f78ba0be651c012aa66128030001f7b82f06d). At the pool with the lock its liquidation [could start](https://stellar.expert/explorer/testnet/tx/75e61edc786594bd477a6d41cd22a3f8088d3d4751c5c9531220a9beea432301).

## What to do with it

- **Your price source comes first.** One wrong source was enough to make the pool alone lend too much. A feed that takes the majority of three independent sources is made for that. It costs less than the lock, and no app has to change. Set `"kind": "majority of three"` in the settings file and run this again to compare. [More on that choice](https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/WHY-NOT-A-FEED.md).
- **What the lock is for:** the hour in which every source is wrong. Then your pool alone can lend all it has. The lock also counts at the worst of the last 20 prices. If every price source lies, it held in our test, with a complete price history, until every price had been false for 95 minutes. It can give way sooner when a price has been missing for long, or right after a real, hard price move. Then only its limit per hour is left. With your settings that is 50,000 USDC in any 60 minutes, and the same again in the next. That is 25% of the deposits, which is a lot. [We propose 5% to start with](https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/NEW-POOL.md#which-ceiling).
- **Your limits:** a loan at the limit is 85.5% of its collateral. If XLM loses more than 14.5% before somebody liquidates, the collateral no longer covers it, with or without the lock.

## What stays open

- Only new loans in USDC against XLM were tried, with a price of XLM that is too high.
- The lock does nothing for liquidations.
- The slow fall was slow: the last 95 minutes were flat. When a real price moves by more than 7.5% in less than that, the lock can refuse honest loans until its sources and its idea of normal have caught up. And after a real rise it goes on counting with the lower price for 95 minutes.
- The stale price was about 10 minutes old. Blend itself takes one up to 24 hours old.
- The sources were ours and did what we told them. This says nothing about how likely your real sources are to fail.
- Your monitoring and your plan for an incident: who is told when the price stops, and who may close the pool. This test writes neither.
- The lock has no outside audit and no pool uses it. Don't put it in front of other people's money before an audit.

## What was tested

| | |
|---|---|
| Settings | `one-source.json`, sha256 `e2c51b8cc68e58ff962b096a8624dfb978358f242d674dbe88f85f4adbfd705d` |
| Pool code | Blend v2, the same bytes as on the main network |
| Your pool alone | `CBJ6DQYL5DYBREV7O7GQF67NLAUX5PULWJE6YKLAP6X7KRNEK6H7MWNC` |
| With the lock | `CBWJYY5SK3Z33EXZ6R6LQWZNX5RWLI4DZKUMQT635UKGRWC5RNOLGBRJ`, lock sha256 `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, confirmed on the network |
| Price of the pool | one source: never hides an old price and has no limit for jumps |
| XLM as collateral | counts for 90%. In the test one is $0.20 |
| USDC as loan | counts for 95%. In the test one is $1 |
| Deposits | 200,000 USDC |
| The lock's rule for XLM | 7.5% from its own normal, if the second price disagrees as well. 1 further source. At least 18 of the 19 prices before have to be there |
| The lock's hourly ceiling | 50,000 USDC |
| It took | 8 min 07 s, 176 transactions |

**How each case was played.** Outage: the source published a round without a price for the asset. Stale: the newest round of the pool's first source was about 10 minutes old, because we wrote its rounds with old times, while the others showed half the price. Depeg: all sources show 80%, in all of their last 20 rounds. Manipulated: 100 times the price, first in the newest round only, then in all 20. "Held" was written at once, nobody waited 95 minutes. How much the risky loan asks for is our choice: two and a half times the hourly ceiling, but never more than 15% of what the pool can lend. So the amounts say nothing about what a real pool could lose. The numbers for each $100 don't depend on it, unless the ceiling cut the loan. All tokens have 7 decimals in the test.

The four cases, outage, stale price, depeg and manipulated market, are the ones that [BLNT's public guide](https://github.com/BLNT-Protocol/blnt-contracts-v3/blob/e4d32d2b3b4aaaf8012198c0e606707742228c0a/docs/POOL_DEPLOYMENT.md#3-pool-oracle) tells everybody to test who opens a pool on its code. BLNT has no part in this tool. The test network is wiped from time to time, and the links end then. The file next to this one keeps every transaction, one per line.
