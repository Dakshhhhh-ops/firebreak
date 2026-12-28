# Ten simulated users at once

**The question of a pool owner:** if ten people use a pool with the [price door](DOOR.md) at the same time for hours, does everybody get the right answer, and does everybody get their money back?

**What came out:** in two runs of four hours, 18,366 calls all ended as our second program had worked out from the rules, and no coin is missing. While one of the two price sources was right, everybody could leave. **When both sources lied for 12 to 14 minutes, the pools lent $4,014 and $12,493 that no collateral covered afterwards, most of it to the attacker. As long as the attacker didn't pay back, the last lender could not get everything out.**

These are simulated users. We run all ten, on Stellar's test network, with test money. It is a test, not proof that anybody wants this. The [rules](../eval/ten-users/RULES.md) and what counts as a failure were on GitHub before the runs. All choices come from the hash of a ledger that we had named before it closed.

## The two long runs

27 December 2026, 22:58 UTC, to 28 December, 03:00 UTC. 240 rounds each, real prices of 4 December with a real fall of 9% in 35 minutes, and false prices on top. The runs differ in one setting, `require_ref`:

| | `history`: setting off | `second-source`: setting on |
|---|---|---|
| A price passes when | it fits the feed's own last 19 rounds **and** the second source | the second source agrees |
| **Honest loans refused while both prices were right** | **165 of 1,562** | **0 of 1,389** |
| of these, in the real fall | 55 | 0 |
| **Lent while both sources lied, and not covered afterwards** | **$4,014** | **$12,560** |
| New debt while exactly one source was wrong by more than 7.5% | 0 | 0 |
| Honest calls refused at a false price | 1,110 | 763 |
| Honest calls refused because a source was silent | 247 | 88 |
| Honest calls refused by the hourly ceiling | 29 | 652 |
| Calls of the ten on the ledger | 9,180 | 9,186 |
| Calls that our second program got wrong | 0 | 0 |
| Times we compared all books with the ledger, and differences | 49, none | 49, none |
| Liquidations started at a false price, and ended by the borrower | 3, all 3 | 2, all 2 |
| Coins missing at the end | 0.0000000 | 0.0000000 |

**This is the choice an owner has.** Off, the pool also refuses honest people for a while after a real fall and after each false price. On, it doesn't, but it believes two lying sources at once. The two runs had different false prices, so don't read the dollars as a race.

## What went wrong

- **Both sources wrong is our weak spot, and it costs real money.** Eight times both lied. Six times nothing or little was lost: the price was too low, wrong by 10%, or half too high for three minutes ($67 of the $12,560). The two long lies, 30 and 100 times too high for 12 and 14 minutes, made the losses. With the setting on, the first loan at the false price went through after 5 seconds. With it off, the lie had to last 7 minutes.
- **The ceiling didn't hold the loss at 10,000 sEURC.** That was the normal ceiling. Our simulated owner had raised it to 24,842 because honest loans had used it up. Then the attacker took 12,590. Who raises a ceiling raises the possible loss.
- **An attack at the ceiling locks others out.** 493 of the 652 honest refusals by the ceiling came after the long lie had begun.
- **One lender waits for the attacker.** At the end the attacker first kept the loans. Everybody else got out, but the last lender was short of 2,624 sEURC in one run and 12,590 in the other. Only when the attacker paid back did they get it. A real attacker would not.
- **Our program stood still 18 times, for five and a half minutes each.** When the simulated owner changed both ceilings at once, it sent two transactions with the same number, and one was lost. Nothing else is wrong with the runs, but in these pauses nobody did anything. We corrected it and started both runs again with new seeds, `history-2` and `second-source-2`. This page gets them when they end, whatever comes out.
- **In a short run before, our program was wrong 5 times.** It started liquidations without naming the debt, and Blend refused. That was our mistake, not the contract's. The rules page has it.

## Leaving in the middle of a false price

XLM was 10 times too high at one source, and in the other run half as high. Everybody without a debt could leave, and everybody who paid back everything. All eight who tried to take out collateral and keep the loan were refused. That is what [DOOR.md](DOOR.md) says. Some had to try again a few seconds later, because the lenders had taken the pool's money out in the same moment.

## The rush: what the door costs when a pool is busy

68 times all ten asked for a loan in the same moment, at the pool with the door and at an equal one without.

| | With the door | Without |
|---|---|---|
| Loans at the first try | 679 of 679 | 680 of 680 |
| Rushes that took a second ledger (about 5 seconds) | 2 of 68 | 0 of 68 |
| Usual fee for a wallet that was there before and has nothing in the pool now | 0.0139 XLM | 0.0128 XLM |

The door costs about 8% more in fees and hardly any time. Once a user sat out, because a falling price had brought their loan into trouble.

## What this doesn't show

- Whether anybody wants it. All ten are programs of ours, and we wrote the door too.
- A really busy network. Ten calls fit into one ledger. A hundred may not.
- A taken-over liquidation. Ours were started and ended, but nobody bought one.
- More than two assets, or a pool that is open for weeks.

## Check it

- `node scripts/ten-users.ts count` counts every number here again from the [saved logs](../eval/ten-users). No network needed. A test compares it with [summary.json](../eval/ten-users/summary.json).
- `node scripts/ten-users.ts check 40` asks the network for calls spread over each log. All 80 of the long runs were there as written. The last three digits of each offered fee are what we expected before sending.
- `node scripts/ten-users.ts try` plays a small one with ten new wallets and no key: a rush, a false price, and everybody leaves. One to four minutes.
- First run `npm ci --prefix packages/sdk`, with Node 22.18 or newer.
