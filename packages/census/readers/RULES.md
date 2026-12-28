# Who reads a price feed on Stellar: the rules of the count

Written on 28 December 2026, before we counted anything. If a rule has to change later, the change and its reason go to the end of this page, and the old text stays.

**The question.** How many contracts on Stellar's main network rely on a price feed, what kinds are they, and how many read only one? The answer may be small. Then we publish it small.

## What is a feed

The contracts in [`feeds.json`](feeds.json), each with the public page that names it: Reflector, RedStone, Chainlink, Band, Pyth, Etherfuse's own feed and Lightecho. DIA names no contract on the main network. Two of them (Pyth, and one of Chainlink's) store no price. They check a signed price that the caller brings along, and we count that as a feed too.

A **price contract** is any other contract whose code offers one of these functions: `lastprice`, `read_price_data`, `read_price_data_for_feed`, `latest_round`, `get_reference_data`. It is an **adapter** if it stores the address of a feed, or of another adapter, or calls one. Otherwise it has a price of its own, or none, and we call it a **feed that isn't on our list**.

## What is a reader

A contract that is no feed and no token, and for which one of these is true:

- **A, by what is stored.** Its live data on the ledger (its own entry, or any entry that it wrote) has the address of a feed or of an adapter in it, or the address is written into its code. And its code has the name of a function that asks a feed for a price: `lastprice`, `price`, `prices`, `twap`, `x_last_price`, `x_price`, `x_prices`, `x_twap`, `read_price_data_for_feed`, `read_price_data`, `read_prices`, `read_price`, `latest_round`, `get_round`, `get_reference_data`, `get_ref_data` or `verify_update`, or `verify` for Chainlink's checker. Without such a name we list it apart: it holds the address, but we see no request for a price.
- **B, by what it did.** In the last 7 days it called a feed or an adapter with one of these functions, in a call that succeeded. This finds the contracts that get the address with each request and store nothing.

The headline is A and B together, with adapters apart. We always say how many come from B alone, because that is what A misses.

Contracts that read only feeds that aren't on our list are counted apart too. Those can be tests, or a project's own price.

## What we say about each

- **Copies.** Many contracts can run the same code. We count contracts, and different codes by the hash of the code.
- **Asleep.** An entry that nobody pays for goes to the archive, and nobody can call the contract until somebody restores it. Those are counted apart.
- **Created.** The ledger of the first write to the contract's own entry. We follow the ledger's own pointers back. If that breaks off, we say "not later than".
- **Used in the last 7 days.** Some contract or account called it in that time, and the call succeeded.
- **How many feeds.** The different feed contracts it reaches, directly or over adapters, and the different companies behind them. **"Only one" means one company.** Reflector's three feeds have the same operators, so three of them still count as one company. We also say how many reach only one feed contract. Two companies in one contract don't mean that it compares them. It can take one for each asset.
- **Kind.** From the names of the functions in its code, first match wins, in this order: adapter; synthetic asset (`cdp`, `trove`, `synth`, or it mints against collateral); lending pool (`borrow`, `liquidat`, or Blend's `submit` with `get_reserve`); bets and futures (`position`, `market`, `bet`, `settle`, `round`, `option`); vault (`deposit` and `withdraw` with `shares`, `strateg`, `rebalance`, `invest` or `total_assets`); exchange (`swap`); test contract (`mock`, `test`, `example`, `demo` or `hello` in a function's name or in the address of its public code); unknown. Then we read the names of every different code ourselves. Where the first match is plainly wrong we correct it and list the correction.
- **Holds money.** It owns tokens that are worth more than $1 together, at the prices of Reflector's and RedStone's feeds. We publish how many do, and no amounts. Money that a contract has passed on to another one isn't seen.
- **A check of its own.** Whether the names in its code point to a comparison of two prices or a limit on price steps (`deviat`, `max_dev`, `median`, `circuit`, `band`, `threshold`, `tolerance`, and what the known Blend adapters store as `max_dev`). Names can mislead, so this is "a sign of it", "no sign of it" or "couldn't tell" if the code has no names. We publish totals only.

We name no project next to a missing check. We say nothing about accounts or people.

## Where it is read

1. **The network's state files**, which hold every entry of the ledger, from `history.stellar.org`. About 5 GB. If a contract isn't in them, it doesn't exist.
2. **Every ledger of the last 7 days**, about 121,000 files, from [the public copy on AWS](https://aws-public-blockchain.s3.us-east-2.amazonaws.com/v1.1/stellar/ledgers/pubnet). They have a record of each call from one contract to another, also of calls that emit no event.

## How we check it

- All 15 opened pools of [our census](../demand/demand-2026-12-28.md) must be found, over their price contracts. If one is missing, the method is wrong.
- At least 15 hits, drawn by chance with a fixed seed, are looked at by hand: is it really a reader? We publish how many weren't.
- **What is missed:** B is the test of A. Of the contracts that really asked a feed for a price in the 7 days, how many did A have? What neither can see: a contract that gets the address with each request and was quiet in these 7 days.

## What the result doesn't mean

A contract that reads a feed isn't a customer. None of them asked us. A copy isn't a second project. And reading one feed isn't a mistake in itself.

## Changes

**1, 28 December 2026, 12:40 UTC, after the first round.** B did its job and showed two holes in A.

- Some compilers keep the name `lastprice` in the code as plain text and not as a number. Others keep the number, but not where we looked. So our reader called contracts silent that had asked for a price that week. Now it looks for all three. Common words like `price` still count only as a number, because as text they stand there for other reasons too.
- Some adapters give their price under names of their own, such as `get_asset_price`. The contracts behind them read a feed all the same, and the first rule didn't see them. So we read the names in every code that reads a feed. If a code does nothing but give a price and let its owner set it up, it is now an adapter as well. [`adapters.json`](adapters.json) has each such code with the functions that give the price. The page says how many readers come only from this change.

**2, 28 December 2026, 13:05 UTC, after the second round.**

- As text, `x_price` also stood in `max_price`, which is no request. That is fixed, so two contracts moved from the readers to the ones that only hold an address.
- We read the names of the functions of every different code. Two kinds were missing, so we added them: token sale, and other (such as payments, domain names, games and tools that run jobs). [`kinds.json`](kinds.json) has every code whose kind we set by hand.
- One more adapter with function names of its own.
- The word `threshold` turned out to mean mostly how much somebody may borrow. So where it is the only sign of a check, we count it apart.
- We expected all 15 opened pools of our census among the readers. 14 are. The 15th, Blend's `Spectra PTs`, has a price contract that works its price out from a date and reads no feed at all. So the method is right about it, and our expectation was wrong. It is counted with the contracts that read no feed on our list.

## The check by hand

The 20 hits are the first 20 awake readers in the order of the SHA-256 of `hand check 1 ` and the address. For each we compared the code and the stored address with a public server, looked at its calls of the 7 days, and simulated calls that could need a price. A simulated call sends nothing.

- 4 asked for a price in the 7 days, and 6 more did in a simulated call.
- 2 are pools of the Blend type. In a simulated call they asked their price contract for its decimals, but stopped before the price because the sender had no deposit.
- For 8 we couldn't build a call that gets as far as a price. There we have only the stored address and the name of the request in the code.
- None of the 20 turned out to be no reader.
