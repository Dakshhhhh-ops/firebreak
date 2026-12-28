# Ten simulated users: the rules of the run, in short

The rules were written before the runs that count. **[The rules word for word, with the table of all runs](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/ten-users/RULES.md).** This page is a summary, and [docs/TEN-USERS.md](../../docs/TEN-USERS.md) says what came out. We run all ten. This is a test, not proof that anybody wants this.

**What runs.** Stellar's test network, new wallets for every run, no real money. Two pools with the same settings, one with the lock and one without. Two long runs side by side, 240 rounds of about 60 seconds each: `history` with `require_ref` off, `second-source` with it on. `history-2` and `second-source-2` repeat them with new seeds, after we had corrected a mistake of ours. All four are counted. The short runs before are published and not counted.

**Where chance comes from.** Every choice comes from the hash of a ledger that [run.json](run.json) named in a commit older than the ledger, so we can't pick a nice run. We fixed the kinds of episodes and their number, and that the longest comes last.

**The ten:** two lenders, three careful borrowers, one who borrows every unit the rules allow, one who pays back in small parts, one with flash loans, one who does all in one list, and an attacker who wakes up when the pool's price is wrong. Nobody takes over a liquidation. They act far more often than real people, so the ceilings are set by what they do: 30,000 XLM and 10,000 sEURC an hour. **The XLM ceiling is about as large as the XLM in the pool, so it protects little there.** The owner raises a ceiling that is 80% used up at right prices, and puts it back later.

**The prices** are four real series from 4 December 2026, with a real fast fall in the middle. On top, at random moments: one source wrong (7 times), both wrong (3 times), a false fall with liquidations (2), a false price while everybody leaves (1), a silent source (2), and at the end both sources wrong for 14 to 16 rounds. **That is our known weak spot: only the ceiling is left.**

**The second program,** [scripts/ten-users-model.ts](../../scripts/ten-users-model.ts), is written from Blend's source and [docs/DOOR.md](../../docs/DOOR.md) and never asks the network. Before a call is sent it writes down the answer it expects, which is also in the last three digits of the fee offered, signed by the sender. Afterwards it goes through everything in the ledger's own order and answers again. Every five rounds all books are compared, unit by unit.

**The rush.** In 34 rounds all ten ask for a small loan in the same moment, once at each pool.

**What counts as a failure of the lock or the pool:**

1. A call goes through that these rules refuse, or the other way round, and the model is right.
2. A loan is paid while exactly one source is wrong by more than 7.5%.
3. In any 60 minutes more leaves than the highest ceiling that was in force.
4. After the last call somebody can't get out, although the attacker has paid back.
5. A coin is missing or too many.
6. At the false price somebody without a debt, or who pays back everything, can't leave for another reason than that the pool's money is lent out.

Of our test: a disagreement whose cause is the model, books that differ, a run that stops early. Counted as a loss, not hidden: what is paid while both sources are wrong, honest loans refused, time and fees in the rush.

**What came of the runs.** One start stopped before it sent anything, because its seed needed more rounds than it had. The first short run had 5 disagreements, all of them our mistake: the attacker started liquidations without naming the debts. `history` stood still 8 times and `second-source` 10 times, for five and a half minutes each, because the owner sent two transactions with the same number. The two repeats had no pause. The four long runs had no disagreement and all books equal. `node scripts/ten-users.ts count` goes through the saved logs again, offline.
