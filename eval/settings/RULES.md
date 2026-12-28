# The same rule with other settings, planned before we ran it

Our rule compares the newest price with the middle one of up to 19 earlier prices and refuses above 7.5%. We show our results for that one setting. A reader may ask whether we picked it because it fits. So we run the same rule with 98 settings over data that already lies in this repo, and publish all of it.

**This is not new evidence that the rule works.** We knew all of this data, and our own setting's results on it, before we wrote this plan. The run shows how much our results depend on the setting, and nothing else.

**What we knew when we wrote it.** Our own row, as published. The 50 settings in [`thresholds.json`](../thresholds.json), tried on 101 days of prices before the attack: that is how our setting was chosen, on 21 December 2026. No price at the 912 real loans was further than 2.33% from its median. February's price was about 100 times too high, so we expect that every setting refuses it, and that February can't tell the settings apart. UwU Lend's price was 4% off, so a tight limit may refuse a case that ours lets through. A smaller grid of 28 settings was planned first. It was never run, on any data.

## 1. The settings

- **Limit:** 2, 3, 4, 5, 6, 7.5, 9, 10, 12.5, 15, 20, 25, 30 and 40%.
- **Number of earlier prices:** 5, 8, 10, 15, 19, 25 and 38.

14 times 7 is 98. Everything else stays as it is, with one exception that can't be avoided: the rule wants at least half of the earlier prices (9 of 19), so each length gets its own half, rounded down. The rule reads at most 19 earlier prices today. For 25 and 38 a small wrapper picks the middle price, and the unchanged code does the rest. A test has to show that the wrapper gives the same answers as the unchanged code where both can run.

If a data set can't carry a length, we leave the cell out and say so. We name the number of settings that really ran on all three data sets.

## 2. The data, each reported apart

- **a. February:** the three loans at YieldBlox. How many are refused?
- **b. The largest wrong-price cases since 2020** ([where they come from](../attacks-elsewhere/README.md)). Of the 20, 16 have stored prices, and February is one of them. The other four were judged from reports or not at all, so they can't run with other settings, and are left out. A case is refused if more than half of the borrowed money is, as on that page. How many of the 16 are refused?
  - Most loans there have 19 stored prices before them. For the 20th to the 38th we take the newest price that we saved for that case at that moment or up to five minutes before it, from the same source. If one is missing for a case, that case is left out at that length.
  - **Quiet days:** the 30 days before, for the 16 cases with data there. For what share of all marks (one every five minutes) that can be judged would the rule have been closed? And how many cases had no false alarm at all?
- **c. The 912 real loans** of December 2026. How many does the price check pass?

**The second source.** Only two of these have one. For the real loans, "with" is the published count: at Fixed v2.1 XLM is refused only if a second feed disagrees by more than 6.9%, so the limit can't change anything for XLM there. "Without" is the frozen rule alone for every pool, also a published count. For February, "with" is the price feed of the token's issuer, which we chose after the attack. The second source's own limit stays at 6.9%. The 15 other cases and all quiet days have no second source, so there it is "without".

Our own setting has to give the published numbers exactly, and a test checks that.

## 3. What we call better

- **The region:** settings that refuse all three loans of February and pass at least as many of the 912 real loans as ours. We say how many of the settings are in it, with and without the second source, and whether our setting sits at its edge. It does if one step up, down, shorter or longer on the grid is outside.
- **Another setting beats ours** if it is at least as good on all four counts (February, the 16 cases, the closed share of the quiet days, the real loans without the second source) and better on one.
- We also name what is best on each count alone.

## 4. What we write

- The first lines of the page say that this is no new evidence.
- If settings beat ours, the page says so near its top, with how many and the best of them. If ours sits at the edge of the region, the same.
- If the result holds only near our setting, that is the headline.
- All cells are saved, also those that look bad for us.
- **Nobody changes our setting because of this.** It would then be fitted to this data, and the published results would no longer belong to it.
- Longer rows have a cost that this data can't show: how long a wrong price must be held before it passes. We say so, and draw no conclusion from it here.

We don't change this file after the first run. If something in it doesn't work, a dated note goes below this line.

---

**28 December 2026, 09:10 UTC, still before the first run, while writing the script.** At Venus, Blizz and Bonzo we saved every change of the price, not a price every five minutes. There the price at a moment is the last change before it, however old, as in the published count. "Up to five minutes before" is for the other cases.
