# The same rule with other settings: the plan, in short

The plan was public before the run. **[Word for word](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/eval/settings/RULES.md).** This page is a summary, and [README.md](README.md) has the results.

A reader may ask whether we picked our setting because it fits. So we run the same rule with 98 settings over data that already lies in this repo, and publish all of it. **This is not new evidence that the rule works.** We knew all of this data, and our own setting's results on it, before we wrote the plan.

**The settings:** limits of 2, 3, 4, 5, 6, 7.5, 9, 10, 12.5, 15, 20, 25, 30 and 40%, each with 5, 8, 10, 15, 19, 25 and 38 earlier prices, of which at least half have to be there. For 25 and 38 a wrapper picks the middle price, and a test compares it with the unchanged code.

**The data, each reported apart:** the three loans of February; the 16 [largest cases](../attacks-elsewhere/README.md) with stored prices, and the 30 quiet days before each; the 912 real loans of December 2026. Only February and the real loans have a second source, and the one for February was chosen after the attack.

**What we call better.** The region: settings that refuse all three loans of February and pass at least as many real loans as ours. We say how many there are, and whether ours sits at the edge. Another setting beats ours if it is at least as good on all four counts and better on one. If some do, the page says so near its top. **Nobody changes our setting because of this:** it would then be fitted to this data.

Longer rows have a cost that this data can't show: how long a wrong price must be held before it passes.

**One note, 28 December 2026, 09:10 UTC, before the first run:** at Venus, Blizz and Bonzo we saved every change of the price, not a price every five minutes. There the price at a moment is the last change before it, however old.
