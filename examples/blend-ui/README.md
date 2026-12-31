# What Blend's own web app has to change for a pool with our lock

**120 added lines and 8 removed ones, in 5 files, plus one line of settings.** 92 of the 120 are code, the rest are comments and empty lines. The list of pools and locks is in the settings. For a pool that isn't in the list, the app asks the wallet to sign the same calls as before.

**Since 28 December there is a shorter way:** with [our library](../../packages/adapter/README.md), which has 201 lines, the same app needs 8 added lines, and 4 go. This patch is only for locks with the code `4da09276...`: one with [the worst-price rule](../../docs/WORST-PRICE.md) has one more error, 8, which the app would name wrongly. The library knows both. It doesn't find a lock behind [the switch](../../docs/SWITCH.md), so it doesn't help at Fixed v2.1 or BLNT Fixed. This page is about the way without it.

Our [lock](../../docs/DOOR.md) is a contract that checks the prices before a Blend pool lends. We measured in [blend-ui](https://github.com/blend-capital/blend-ui/tree/eea41c0cedc734ac23e7746c691b6633d9acd166), Blend's open-source web app (MIT licence), at the commit of 10 December 2026. [`lock.patch`](lock.patch) holds every change. It is our work, not Blend's. Nobody at Blend asked for it or has reviewed it.

**Why more than two lines?** In [our small example](../borrow-through-the-door.ts) two lines change and one new answer has to be read. That is still true for a script. A real app also shows a preview, a minimum and an error text, and each of them expects the pool's own answer. We built a copy with only the address changed: its loan form still said "Loading estimate..." after 45 seconds for an honest loan, and its button stayed off.

| File | Added, removed | What it does |
|---|---|---|
| `src/utils/lock.ts`, new | 90, 0 | Finds the lock of a pool. Reads its answer, `Done` or `Refused`, and says the reason in plain words. Turns its trial run into the one the forms know, with the new balances |
| `src/contexts/wallet.tsx` | 23, 7 | Sends the request to the lock. Reads the answer three times: while the user types, before the wallet opens, and after the transaction |
| `src/hooks/api.ts`, `types.ts` | 4, 0 | Keeps the lock's address and the owner's real minimum with the pool's data |
| `src/utils/txSim.tsx` | 3, 1 | Shows the reason below the form |

The forms for supply, borrow, repay, withdraw and auctions are unchanged. So is everything the app reads from the pool. If the owner takes the lock off, the app goes back to the pool by itself; we did not try that case. One gap is left: the form doesn't show how much may still leave the pool this hour. The user learns it from the error text.

## What happened on the test network

A program played the user, with a new wallet and test money, in a browser without a window. The rules are the `assert` lines in [`run.ts`](https://github.com/Dakshhhhh-ops/firebreak/blob/aebbbaa34e61de1b685cf588ef6af30bef524036/examples/blend-ui/run.ts), written before the run. All 20 steps passed ([the run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52173912711), [its log](run.json)).

| | Pool without the lock | Pool with the lock |
|---|---|---|
| App as it is, honest loan of 10 | [paid](https://stellar.expert/explorer/testnet/tx/f4463220419f07d60f12cdd7d54bee17ba7e43cf53d36da201ffaaac7680cc6b) | Not possible: `MinCollateralNotMet`. The page asks for a collateral of "$1,701.41Z" |
| Changed app, honest loan of 10 | [paid](https://stellar.expert/explorer/testnet/tx/2196ecf2a6432ad659e35d383cd8a4c5d19bf60e6d43871980bd01b0cc8cfa28) | [paid](https://stellar.expert/explorer/testnet/tx/fa6e1fd92fb975f2ee487c037b40d81ce3d495a71daa447d1548e01130d6895f) |
| App as it is, 1,000 at a false price | [**paid**](https://stellar.expert/explorer/testnet/tx/b97b7eeb68a6b19965af0518cb3897ed6447500de51d592bf430fa6834d4fb5d) | Not tried |
| Changed app, 1,000 at a false price | [**paid**](https://stellar.expert/explorer/testnet/tx/fcbfa153ea21e1c84ac8c7420994df825f229b7ee532c4cbeaa0695c2d4f8c7f) | Refused in the form, with the reason. Nothing to sign |
| Changed app, the price turns false while the wallet is open | Not tried | [The transaction succeeds and lends nothing](https://stellar.expert/explorer/testnet/tx/48b3ebb25d7483c5becd86cde57189494586c7ee814b47d81f57f313928496b2). The app says it failed, and why |
| Changed app, pay back and leave at the false price | Not tried | [paid back](https://stellar.expert/explorer/testnet/tx/f14154b7f6ba2627ee927a203092fbf6e7a824a3eaa62332757c8df2616dcbd2), [withdrawn](https://stellar.expert/explorer/testnet/tx/d82dd0ba671d065e08a0c83a414e5341c699d0527c9ac0683051f61ad26ffadb) |

The changed app also named the ceiling when the user asked for 2,501 tokens and 2,500 may leave per hour.

| Blend's app as it is | Our changed copy, honest loan |
|---|---|
| ![Blend's app as it is, at our pool with the lock: the loan form says MinCollateralNotMet](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/ab98881398de95210327efcbdd7dbcca0dccd8ae/examples/blend-ui/before-loan.png) | ![Our changed copy: the loan form shows the preview and the button works](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/ab98881398de95210327efcbdd7dbcca0dccd8ae/examples/blend-ui/honest-loan-before-sending.png) |
| **Our changed copy, false price** | **Our changed copy, the price turned false while the wallet was open** |
| ![Our changed copy: refused by the lock, with the reason, and the button is off](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/ab98881398de95210327efcbdd7dbcca0dccd8ae/examples/blend-ui/refusal.png) | ![Our changed copy: transaction submission failed, refused by the lock, with the reason](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/ab98881398de95210327efcbdd7dbcca0dccd8ae/examples/blend-ui/refusal-after-signing.png) |

Before that, [one run](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52169838127) stopped because we installed with the wrong npm version, and [one](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52170393259) because we had expected another spelling of "$1,701.41Z". The patch is the same in all of them. [One more](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52171851787) passed on our earlier pair of pools, with the same words at every step.

## What we did not try

- Real wallets. A stand-in signed where the Hana browser extension would.
- Phones, the auction form, and the step that wakes up data the network has put to sleep.
- The main network. There is a limit to know about: the lock reads 20 past prices for each asset it checks, and each one adds to the list of data a transaction touches. Blend's toolkit adds the coming price round to that list only while it is shorter than 100. By our count, five checked assets are too many for that. A loan signed just before a new price can then fail. Nothing is lent, and the user has to send it again.
- Other apps. Their number will differ.

## Wallets, and contracts that borrow for their users

We read code for this part and tried none of it.

- **A wallet that only signs** changes nothing. If it shows "success" after a refused loan, that is true for the transaction and wrong for the loan.
- **A wallet that builds the loan itself** needs what this app needs: the lock's address, the answer read before and after signing, and the reason shown.
- **A contract that borrows for its users** calls the lock's `submit` with the arguments it gives the pool today. It has to read the answer, because `Refused` is not an error: the contract would go on without the money. The simplest way is to fail on `Refused`, so that everything before it is undone. If the contract itself is the borrower, it also has to authorise the pool's call in advance, because the lock now stands between them.

## Do it again

In a copy of this repository:

```sh
git clone https://github.com/blend-capital/blend-ui && cd blend-ui
git checkout eea41c0cedc734ac23e7746c691b6633d9acd166
git apply --stat --apply ../examples/blend-ui/lock.patch   # counts files and lines
npx npm@11.13.0 ci
```

In `.env.testnet`, set `NEXT_PUBLIC_BACKSTOP_V2_1` to `contracts.backstop.id` from `deployments/testnet.json`, and add a line with `door_pool` and `door` from `deployments/testnet-door.json`:

```sh
NEXT_PUBLIC_LOCKS='{"<door_pool>":"<door>"}'
```

Then `npm run build:testnet` writes the app to `out`. The simulated user compared three copies: as it is, only the address changed, and patched. [Its program](https://github.com/Dakshhhhh-ops/firebreak/blob/aebbbaa34e61de1b685cf588ef6af30bef524036/examples/blend-ui/run.ts) and [the job with every command](https://github.com/Dakshhhhh-ops/firebreak/blob/aebbbaa34e61de1b685cf588ef6af30bef524036/.github/workflows/app-patch.yml) stand at the commit where they last ran, and need no key. What still runs is [the same walk with our library](../../packages/adapter/blend-ui/run.ts), by [`evidence-app-adapter.yml`](../../.github/workflows/evidence-app-adapter.yml). It sets a false price in a test feed that everybody shares, for a few minutes, and then sets it back.
