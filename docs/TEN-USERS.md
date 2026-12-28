# Ten simulated users at once

**The question of a pool owner:** if ten people use a pool with the [price door](DOOR.md) at the same time for hours, does everybody get the right answer, and does everybody get their money back?

**What came out:** in four runs of four hours, 38,914 calls all ended as our second program had worked out from the rules, and no coin is missing. While one of the two price sources was right, everybody could leave. **Once in each run both sources lied for about 13 minutes. The four pools then lent $39,082 that no collateral covered afterwards, most of it to the attacker. As long as the attacker didn't pay back, the last lender could not get everything out.**

These are simulated users. We run all ten, on Stellar's test network, with test money. It is a test, not proof that anybody wants this. The [rules](../eval/ten-users/RULES.md) and what counts as a failure were on GitHub before the runs. All choices come from the hash of a ledger that we had named before it closed.

## The four long runs

27 December 2026, 22:58 UTC, to 28 December, 07:20 UTC. 240 rounds each, real prices of 4 December with a real fall of 9% in 35 minutes, and false prices on top. Two runs have the setting `require_ref` off, two have it on:

| | Setting off | Setting on |
|---|---|---|
| A price passes when | it fits the feed's own last 19 rounds **and** the second source | the second source agrees |
| **Honest loans refused while both prices were right** | **454 of 3,394** | **0 of 2,929** |
| of these, in the real fall | 107 | 0 |
| **Lent while both sources lied, and not covered afterwards** | **$16,771** | **$23,175** |
| New debt while exactly one source was wrong by more than 7.5% | 0 | 0 |
| Honest calls refused at a false price | 2,232 | 1,383 |
| Honest calls refused because a source was silent | 554 | 411 |
| Honest calls refused by the hourly ceiling | 69 | 1,063 |
| Calls of the ten on the ledger | 19,739 | 19,175 |
| Calls that our second program got wrong | 0 | 0 |
| Times we compared all books with the ledger, and differences | 98, none | 98, none |
| Liquidations started at a false price, and ended by the borrower | 9, all 9 | 6, all 6 |
| Coins missing at the end | 0.0000000 | 0.0000000 |

**This is the choice an owner has.** Off, the pool also refuses honest people for a while after a real fall and after each false price. On, it doesn't, but it believes two lying sources at once. Every run had other false prices, so don't read the dollars as a race.

## What went wrong

- **Both sources wrong is our weak spot, and it costs real money.** It happened 16 times. The four long lies, with XLM 30 or 100 times too high, cost $4,014, $12,757, $12,493 and $9,818. Of the twelve short ones, of two to six minutes, nine cost nothing and three cost $864 together, all with the setting on. With it on, the first loan went through 5 seconds after the long lie began. With it off, after 7 and 10 minutes.
- **A raised ceiling protects less.** The normal one was 10,000 sEURC an hour. In three of the four runs our simulated owner had raised it to more than 21,000, because honest loans had used it up. In two of these the attacker then took more than 12,000. Whoever raises a ceiling raises the possible loss.
- **A used-up ceiling stops everybody.** In two rushes of one run, 17 of 20 loans were refused five times in a row, until the owner raised the ceiling. No attack was running. And 803 of the 1,132 honest refusals by the ceiling came after the long lies had begun.
- **One lender waits for the attacker.** At the end the attacker first kept the loans. Everybody else got out, but in each run the last lender was short: of 2,624, 12,047, 12,590 and 9,272 sEURC. Only when the attacker paid back did they get it. A real attacker would not.
- **Our program stood still 18 times in the first two runs, for five and a half minutes each.** When the simulated owner changed both ceilings at once, one of the two transactions was lost. We corrected that and ran both again with new seeds. All four are counted here.
- **In a short run before, our program was wrong 5 times.** It started liquidations without naming the debt, and Blend refused. That was our mistake, not the contract's. The rules page has it.

## Leaving in the middle of a false price

Once in each run, while XLM was wrong at one source: ten times, half or a tenth of the real price. Everybody without a debt could leave, and everybody who paid back everything. All 13 who tried to take out collateral and keep the loan were refused. That is what [DOOR.md](DOOR.md) says. Some had to try again a few seconds later, because the lenders had taken the pool's money out in the same moment.

## The rush: what the door costs when a pool is busy

136 times all ten asked for a loan in the same moment, at the pool with the door and at an equal one without.

| | With the door | Without |
|---|---|---|
| Loans at the first try | 1,342 of 1,359 | 1,360 of 1,360 |
| Never got it, because the ceiling was used up | 17 | 0 |
| Rushes that took a second ledger (about 5 seconds) | 10 | 11 |
| Usual fee for a wallet that was there before and has nothing in the pool now, by run | 0.0139 to 0.0161 XLM | 0.0128 to 0.0148 XLM |

The door costs 8 to 9% more in fees and no time that we could measure. What it can cost is the loan itself, when the ceiling is too low for the pool. Once a user sat out, because a falling price had brought their loan into trouble.

## What this doesn't show

- Whether anybody wants it. All ten are programs of ours, and we wrote the door too.
- A really busy network. Ten calls fit into one ledger. A hundred may not.
- A taken-over liquidation. Ours were started and ended, but nobody bought one.
- More than two assets, or a pool that is open for weeks.

## Check it

- `node scripts/ten-users.ts count` counts every number here again from the [saved logs](../eval/ten-users). No network needed. A test compares it with [summary.json](../eval/ten-users/summary.json).
- `node scripts/ten-users.ts check 40` asks the network for calls spread over each log. All 160 of the long runs were there as written. The last three digits of each offered fee are what we expected before sending.
- `node scripts/ten-users.ts try` plays a small one with ten new wallets and no key: a rush, a false price, and everybody leaves. One to four minutes.
- First run `npm ci --prefix packages/sdk`, with Node 22.18 or newer.
