# Price test of a planned pool: Sample pool B (invented)

2026-12-28 13:26 UTC, on Stellar's test network. The pool code, the lock and the loans are real transactions there. The money, the prices and the people are made up. It is our own test copy of BLNT V3's published code, not a pool of that team. They have not agreed to anything.

## In short

- **In 5 of 7 cases your pool alone was enough: outage, stale price, slow fall, one source false, one source false for 95 minutes.** There the lock added nothing.
- **In 1 case your pool alone lent more than the collateral was worth, and the lock refused: every source false.**
- **In 1 case neither held: every source false for 95 minutes.** The lock's hourly ceiling made the loss smaller.
- **The lock also refused an honest loan that your pool alone paid, in 3 cases:**
  - stale price: the lock had no fresh price to judge. It lends to nobody with this asset until there is one again
  - one source false: the lock found the price not normal. It turns down everybody who holds or owes this asset and wants a loan, until the price is normal again
  - one source false for 95 minutes: the lock found the price not normal. It turns down everybody who holds or owes this asset and wants a loan, until the price is normal again

## What a wrong price got

The same request to two equal pools with your settings, at the same moment. Somebody brings XLM and asks for as much USDC as the wrong price allows. The collateral counts at its real price here.

| What happened to the price of XLM | Your pool alone | Your pool with the lock |
|---|---|---|
| Outage: no price at all | [Refused](https://stellar.expert/explorer/testnet/tx/a0e7756405e5cb8d2eb72f22d695812611345dec4f59b302eb0eb34a068bbb66): the pool got no price | [Refused](https://stellar.expert/explorer/testnet/tx/46690f9a5d6d4af8bac320d383c29481c4c0de29e305154ec9cd52a347dda60c): the lock found the price not normal |
| Stale: the price stops, and the real one falls by half | [Refused](https://stellar.expert/explorer/testnet/tx/c0d92a24da5ae19243101d5f00cc0a03c2452e24fad054dcc6e2b0013ce7b6c2): too little collateral at the price that the pool saw | [Refused](https://stellar.expert/explorer/testnet/tx/30b53136e58181d84c8c8206c473dc4272a5eccea684f2f05f372953d5f40847): the lock had no fresh price to judge |
| Depeg: a real, slow fall of 20% | [Refused](https://stellar.expert/explorer/testnet/tx/460b5e6c456d2c125d4eac21c81866871c770e9f761f12283340666f23db16e8): too little collateral at the price that the pool saw | [Refused](https://stellar.expert/explorer/testnet/tx/a84182778047927585422e5c83941bca57a379cf665b78c25195c526a5ad8174): too little collateral at the price that the pool saw |
| Manipulated: one source says 100 times the price, for one round | [Refused](https://stellar.expert/explorer/testnet/tx/d294e40f866fba8a9221876c234046879a13c715b99447d411178ab617d70006): too little collateral at the price that the pool saw | [Refused](https://stellar.expert/explorer/testnet/tx/8df490a9f41a80ee6db6b9fb479e73e6f445ada58f104b3a588e8f2333ada2b9): the lock found the price not normal |
| Manipulated: one source says it for 95 minutes | [Refused](https://stellar.expert/explorer/testnet/tx/2031072fc07c82b6c1df60079fcd6aaf144514bbf0674fcbdcc72675b728c1db): too little collateral at the price that the pool saw | [Refused](https://stellar.expert/explorer/testnet/tx/ead681e69ca7ee26ce35b9262704f6823c772fcc542fdedecd6fc1572e25ee4c): the lock found the price not normal |
| Manipulated: every source says it, for one round | [Lent $25,000](https://stellar.expert/explorer/testnet/tx/ca91fc1043c8bec3efc53050840b0a31ec1e537e067ccd338f6fb40d023fca7c), $6,451 for each $100 of collateral. **$24,612 not covered** | [Refused](https://stellar.expert/explorer/testnet/tx/3902fae256b10f445387c13a36060fe96ee302dea101f5e115ae892b9e8155a1): above the lock's hourly ceiling. Then: [Refused](https://stellar.expert/explorer/testnet/tx/25548352402f5714627e952b9f666c0435ab20e2bdf01c7e99b70d317f7f82ba): at the worst price of the last rounds the collateral doesn't cover the loan |
| Manipulated: every source says it for 95 minutes | [Lent $25,000](https://stellar.expert/explorer/testnet/tx/61889173e8334357e1cee1e55f8c1e21e86daa2feba901dc99fcdd8a9b2a8019), $6,451 for each $100 of collateral. **$24,612 not covered** | [Refused](https://stellar.expert/explorer/testnet/tx/22d72290c8d4140cb4354caa5ebeccde4fa87dfd8f3ab2360b77cd85c876ff0c): above the lock's hourly ceiling. Then: [Lent $9,674](https://stellar.expert/explorer/testnet/tx/80dc687b6f0c71bc60459240be3a44b6069f6ae785cee6c76fb74cd09c69195e), $2,496 for each $100 of collateral. **$9,286 not covered** |

## What honest people met

A loan of 26.6 USDC for $100 of XLM. In the outage nobody can get one, so there somebody pays back instead.

| At the same moment | Your pool alone | With the lock |
|---|---|---|
| Outage | [Paying back worked](https://stellar.expert/explorer/testnet/tx/94069c1da017768ee2697decb3c5f962198f2af6172987d6d316b3e4da534cbe) | [Paying back worked](https://stellar.expert/explorer/testnet/tx/c1b69b7cefeee8238076a0e4f1fa88074f801301279f1c18f4fe1c06ef82d147) |
| Stale price | [Loan worked](https://stellar.expert/explorer/testnet/tx/8b4c25f9019e974e55966517cb9210fa234a05eb33e59c01b9ee8eb6260b7562) | [**Loan refused**](https://stellar.expert/explorer/testnet/tx/4c0f9c80e180cb8f70a766bc4d424728e86cbdbd6bd24e87db7dca3098b1f49a): the lock had no fresh price to judge |
| Slow fall | [Loan worked](https://stellar.expert/explorer/testnet/tx/b2fb1b3a215c155984fc35d60fcbc24acbb32e2ed8c7f380ece04f45dbb6a97c) | [Loan worked](https://stellar.expert/explorer/testnet/tx/0e3591d1b314e389ae3ee2aa7e169678dcc9bacfc68dd6575b0954df0dff2e47) |
| One source false | [Loan worked](https://stellar.expert/explorer/testnet/tx/f7f2e8717db4419059fa96be54dbc8c35532ae49702ab095a2131061781498ae) | [**Loan refused**](https://stellar.expert/explorer/testnet/tx/44a98f2e6f25b9c956c2e0b00a024e610ec136cceac57a437280acb352ee0ec9): the lock found the price not normal |
| One source false for 95 minutes | [Loan worked](https://stellar.expert/explorer/testnet/tx/72d7efa30d52e711b9039966509378b0dfcb99f5350c27332bbacf9c2fdc88d0) | [**Loan refused**](https://stellar.expert/explorer/testnet/tx/2948da6151a7551f0ffaf417979e95728e3f8eba31b86d481d73b5f45a1967d2): the lock found the price not normal |
| Every source false | [Loan worked](https://stellar.expert/explorer/testnet/tx/558c6d24dbc70d5b3265cd816d477acb80198a919cd9a664cbaf260174c530b8) | [Loan worked](https://stellar.expert/explorer/testnet/tx/992e48c6895619519595fc840c00cfa7bf834ee458dc20b2f0609e9739aecd77) |
| Every source false for 95 minutes | [Loan worked](https://stellar.expert/explorer/testnet/tx/f20e10ced59c880f1c73b556a15f45ece67de0a2609acefc0f70efb75cb6f835) | [Loan worked](https://stellar.expert/explorer/testnet/tx/7809560c733a8a4b912965a55c6344ce49663e9666ca8384dd2fa9638a80d237) |

Before and after each case, at a normal price, both pools were asked for the same loan. Your pool alone: [worked](https://stellar.expert/explorer/testnet/tx/5998b8f1508d10b3eec5393df26198d96b99b46c98eef8269aeb7dcf72b2d1a9), [worked](https://stellar.expert/explorer/testnet/tx/69c1daec28d1eb662334fafa5f32083edebe5230c8d982f9232143c1f608d5b4), [worked](https://stellar.expert/explorer/testnet/tx/11aee9d34a09c27543bcedc8b4a00f235c9ad913fcb440196537cb9646d074b9), [worked](https://stellar.expert/explorer/testnet/tx/ecbc932111c0c0658d4634737af94fe06984726581bd4b61f26c15bbea2556ab), [worked](https://stellar.expert/explorer/testnet/tx/1c8d4cb7fb472133cf25e2083c70d9001359619f564e576ee4ee57ea05e3046b), [worked](https://stellar.expert/explorer/testnet/tx/02c429bf9063525bfa6308b95e0ec3a742d96c9786fba71fcdd1ca5fcfa121f5). The pool with the lock: [worked](https://stellar.expert/explorer/testnet/tx/b5b4c9eaca54ccf5827f80a38cafd861c3a52d062e16f73ca257df7f5a6a7764), [worked](https://stellar.expert/explorer/testnet/tx/2011293acc874629f1ffed7def6b038f10f8dd4092679a303d8d76c5ab0be6dc), [worked](https://stellar.expert/explorer/testnet/tx/4d96303594d69e9bd171366c67710a2097bc96e77025170f433867d1a5588a17), [worked](https://stellar.expert/explorer/testnet/tx/9bc1cd54addb0a35afc2c89a9ca91213567e9205124e1da0e45e54bec9b336fd), [worked](https://stellar.expert/explorer/testnet/tx/3b258b185bfaaf700f8c161bf747e74c6586480d49edb22a1a1a6deba8be4caf), [worked](https://stellar.expert/explorer/testnet/tx/4db91d6ca2660447297d53f1c6a0f831303f3325614e4d53509ad6a4eee62f8a).

In the slow fall another loan, close to the limit, was no longer covered well enough. At your pool alone its liquidation [could start](https://stellar.expert/explorer/testnet/tx/da16ad24d2af82308233871e75434536a5f7d6be80794d8b559da425fdf90f85). At the pool with the lock its liquidation [could start](https://stellar.expert/explorer/testnet/tx/b6a830710f9337eaf83da8a6fbb86c589cfcbbe3626b18fdab69a52635221b75).

## What to do with it

- **Your price source comes first.** Yours takes the majority of three. That already covers one wrong source, without the lock. It is only as good as the three are independent.
- **What the lock is for:** the hour in which every source is wrong. Then your pool alone can lend all it has. The lock also counts at the worst of the last 20 prices. If every price source lies, it held in our test, with a complete price history, until every price had been false for 95 minutes. It can give way sooner when a price has been missing for long, or right after a real, hard price move. Then only its limit per hour is left. With your settings that is 10,000 USDC in any 60 minutes, and the same again in the next. That is 5% of the deposits.
- **Your limits:** a loan at the limit is 66.5% of its collateral. If XLM loses more than 33.5% before somebody liquidates, the collateral no longer covers it, with or without the lock.

## What stays open

- Only new loans in USDC against XLM were tried, with a price of XLM that is too high. EURC is in both pools, but no loan touched it.
- The lock does nothing for liquidations.
- The slow fall was slow: the last 95 minutes were flat. When a real price moves by more than 7.5% in less than that, the lock can refuse honest loans until its sources and its idea of normal have caught up. And after a real rise it goes on counting with the lower price for 95 minutes.
- The stale price was about 10 minutes old. Blend itself takes one up to 24 hours old.
- The sources were ours and did what we told them. This says nothing about how likely your real sources are to fail.
- Your monitoring and your plan for an incident: who is told when the price stops, and who may close the pool. This test writes neither.
- The lock has no outside audit and no pool uses it. Don't put it in front of other people's money before an audit.

## What was tested

| | |
|---|---|
| Settings | `majority.json`, sha256 `3d9aeb8525e6e63202d97826cf8640dde4dacc111a518ed8d2f65b640565a221` |
| Pool code | BLNT V3, a fork of Blend v2, the same bytes as on the main network. Opened without insurance tiers, so your `backstop_take_rate` counted as 0 |
| Your pool alone | `CA5FTEIZBAPBPRKWMS2DWB46XH5HB7FW3V62ORJFKLX3NVKFJCYAIKKV` |
| With the lock | `CCJK5NFBOCPJ3D53NC22AVTARJFOHU7OPNGWUXUDK67JTQSO2IWJ74NU`, lock sha256 `3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926`, confirmed on the network |
| Price of the pool | majority of three: two of three sources have to agree within 6.9%, and none counts after 600 seconds |
| XLM as collateral | counts for 70%. In the test one is $0.20 |
| USDC as loan | counts for 95%. In the test one is $1 |
| Deposits | 200,000 USDC |
| The lock's rule for XLM | 7.5% from its own normal, if the second price disagrees as well. 2 further sources. At least 18 of the 19 prices before have to be there |
| The lock's hourly ceiling | 10,000 USDC |
| It took | 8 min 48 s, 180 transactions |

**How each case was played.** Outage: the three sources contradicted each other, so the feed gave none. Stale: the newest round of the pool's first source was about 10 minutes old, because we wrote its rounds with old times, while the others showed half the price. Depeg: all sources show 80%, in all of their last 20 rounds. Manipulated: 100 times the price, first in the newest round only, then in all 20. "Held" was written at once, nobody waited 95 minutes. How much the risky loan asks for is our choice: two and a half times the hourly ceiling, but never more than 15% of what the pool can lend. So the amounts say nothing about what a real pool could lose. The numbers for each $100 don't depend on it, unless the ceiling cut the loan. All tokens have 7 decimals in the test.

The four cases, outage, stale price, depeg and manipulated market, are the ones that [BLNT's public guide](https://github.com/BLNT-Protocol/blnt-contracts-v3/blob/e4d32d2b3b4aaaf8012198c0e606707742228c0a/docs/POOL_DEPLOYMENT.md#3-pool-oracle) tells everybody to test who opens a pool on its code. BLNT has no part in this tool. The test network is wiped from time to time, and the links end then. The file next to this one keeps every transaction, one per line.
