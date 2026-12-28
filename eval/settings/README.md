# The same rule with 98 settings

**This is not new evidence that the rule works.** We knew all this data before [we planned the run](RULES.md). It shows how much our results depend on the setting.

**53 of the 97 other settings do better than ours on this data.** All of them allow a larger jump, look at fewer prices, or both. We don't change ours. It was frozen before [the test on live prices](../forward/RULE.md) of 27 to 29 December, and a change would fit it to this data, which favours loose limits.

<picture><source media="(prefers-color-scheme: dark)" srcset="settings-dark.svg"><img src="settings.svg" width="700" alt="A grid of 98 settings. Every one refuses February's loans and 13 to 15 of 16 attacks. Looser limits and shorter rows close less often. Five tight settings with long rows pass fewer real loans. Ours, 7.5% of 19 prices, is not among them."></picture>

In plain words: the attacks here moved prices so far that almost any limit catches them.

- **February:** all 98 settings refuse its three loans, so it can't show that ours is right.
- **Attacks with stored prices:** 13 to 15 of the 16, February included. 14 settings refuse one attack more, at limits of 2 and 3%, and all are closed longer.
- **912 real loans:** 93 of 98 settings pass as many as ours, 95 with the second source. Ours isn't at the edge.

| Limit, earlier prices | Attacks | Quiet days closed | Loans passed |
|---|---|---|---|
| **7.5%, 19 (ours)** | 14 | 0.92% | 874 |
| 3%, 19 | 15 | 1.73% | 874 |
| 15%, 19 | 14 | 0.49% | 874 |
| 7.5%, 5 | 14 | 0.43% | 874 |
| 40%, 5 | 14 | 0.01% | 874 |

**Not visible here:** a looser limit lets larger errors pass, and a shorter row accepts a held wrong price sooner.

[All rows](results.json): `node eval/settings/settings.ts`
