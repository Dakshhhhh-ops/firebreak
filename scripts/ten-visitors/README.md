# Ten simulated visitors at the same moment

Several people may open [the site](https://firebreak-stellar.vercel.app) in the same hour and attack the same two test pools. So we send ten simulated visitors at once and look at what each of them gets. They are programs on browser engines on GitHub's Linux machines, and the phones are screen sizes and settings, not real phones. It doesn't show that anybody wants the site. [The long version](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/scripts/ten-visitors/README.md) has each visitor, each repair and every rule in full.

## What came out

| Round | Site | Big button: true result at the first press | Live page: finished within three presses |
|---|---|---|---|
| 27 Dec 2026, 20:18 UTC, disturbed | online then | 4 of 7 | 2 of 7 |
| 27 Dec 2026, 21:32 UTC | online then | 9 of 10 | 2 of 10 |
| 27 Dec 2026, 21:51 UTC | next version, before it went online | 10 of 10 | 10 of 10 |
| 27 Dec 2026, 22:48 UTC | the same, one small repair later | 10 of 10 | 10 of 10 |
| 28 Dec 2026, 01:31 UTC | online, commit d86ba5d | 10 of 10 | 10 of 10 |
| 28 Dec 2026, 03:01 UTC | online, commit 6d38dcd | 10 of 10 | 10 of 10 |
| 28 Dec 2026, 04:49 UTC, **passed** | online, commit 5ec51a1 | 10 of 10 | 10 of 10 |
| 28 Dec 2026, 08:36 UTC, **passed** | online, commit 303f4c6 | 10 of 10 | 10 of 10 |

**The last two rounds passed by our own rules: every visitor finished every step.** The six before them did not. In the first two, the big button or the live page failed. In the third, one visitor's Firefox couldn't read the main network, a fault in our test. In the next three, the dry run of the emergency stop stood still in Safari's engine. The page now ignores the empty mouse moves that caused it. On a real iPhone we haven't tried it.

We first published the rounds of 22:48 and 01:31 as passed. That was wrong. Our check only asked if some text had changed, and the pause sign was enough. The screenshots showed the truth. We then found the same weakness in four other checks and made them stricter: in the first six rounds the slider on the policy page is not proven. In the round of 03:01 the saved log says 12 of 12 for the iPhone, and it was 11.

In the last round the ten pressed the big button within 8 seconds and had a true result after 28 to 60 seconds, the one on slow 3G after 144. Up to 22 seconds of that were spent waiting for a turn. One visitor had 28 errors in the console: 27 from a public server that refused GitHub's address, one from a file on GitHub that answered 503. All 17 claims on the proof page passed for each of the ten.

**Broken on purpose,** one visitor at a time, while something around the site fails: of eight cases that leave the test pools alone, 3 were as they should be on the site before and 8 on the next version. Of ten on the test pools, all 10 on the next version; the site before was not tried. One run of the sleeping phone doesn't count, because the browser had not really put the page to sleep.

**What broke on the way,** all repaired: visitors spoiled each other's attacks, errors came without usable words, pages waited for ever when a server never answered, one missing file left an empty page, pages were too wide on phones and tablets, and two links led nowhere. In the first round GitHub gave us no Mac for three of the ten.

The logs of all rounds are in [scripts/ten-visitors/runs](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae/scripts/ten-visitors/runs), at that commit. `node scripts/ten-visitors/visitors.ts table <folder>` counts one again and asks the test network about every transaction. It needs `npm ci` in packages/sdk and in scripts/ten-visitors.

## The rules, written before the first run

**Who comes.** chrome, firefox and safari (WebKit) at 1920 x 1080; iphone and tablet (WebKit) and android (Chromium) with the screen and touch of those devices; laptop (Firefox, 1280 x 600); slow (Chromium, 400 kbit/s and 2 seconds until an answer starts); keyboard (no mouse); large-text (200%, reduced motion).

**What each one does.** The tour of [JUDGE.md](../../JUDGE.md), page by page. Two come back afterwards and press the big button again. Two also press "BLNT Fixed" on the check page, and three play the emergency stop's dry run, which has to reach the second picture by itself. On the proof page as many claims must pass as the button names, none may fail and none may stay unchecked.

**The same moment.** All ten press "Try to steal" within ten seconds. The hash of a ledger that didn't exist when the run began decides who presses when, so nobody can pick a lucky order.

**What a press can come to.**

- *True result.* One pool paid, the other refused, and the test network says the same about every linked transaction.
- *Told to try again.* A sentence says what happened and what to do, and the button works again. Three presses at most.
- *Failure.* Everything else: a number or a word that the network doesn't confirm, a sentence nobody can use, or no end within four minutes.

**The run fails** if one press is a failure, if a visitor has no true result after three presses, or if a step of the tour can't be finished. Console errors, failed requests, covered text, dead links, what the keyboard can't reach and the times are counted and published. Every run is published, also the bad ones.

**Trouble on purpose,** with rules from before its first run: a server refuses, is slow or never answers; the visitor loses the line, sleeps, reloads or opens two tabs; somebody leaves while the price is wrong; the prices are a day old; a file of the site is missing. The visitor must be told within four minutes, a press after the trouble must give a true result, and an empty page is a failure.

**What is not like real life.** The ten share two internet addresses, eight of them read the main network from another public server than usual, and WebKit is Safari's engine, not Safari.

## Every page, for everybody

[pages.ts](pages.ts) opens every page of the site in Chromium, Firefox and WebKit, [on GitHub](../../.github/workflows/pages.yml) at every push to main. It checks accessibility with [axe-core](https://github.com/dequelabs/axe-core) (WCAG 2.2, A and AA), the keyboard alone, no scrolling sideways at 360 pixels, the menu, less motion if asked for, and no console errors. Then it plants nine faults, one at a time, and fails if it misses one. Stellar's servers are answered from [a file](answers.json.gz).

| 28 December 2026 | Critical | Serious | Moderate | Minor |
|---|---|---|---|---|
| [First run, 12:03 UTC](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52290855150), without Firefox | 9 | 406 | 1 | 2 |
| [After the repairs, 12:49 UTC](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52298422685), with Firefox | 0 | 0 | 0 | 0 |

The nine critical ones were faults of the check itself. Of the serious ones, 370 were links to the block explorer whose name for screen readers lacked the text on the screen, and 35 were two pages too wide on a phone. axe-core could not judge the contrast of about 65 places, so we measured every visible text once in Chromium: the lowest was 4.55 to 1, and 4.5 is needed.

**Not checked:** a real iPhone, Safari itself, a screen reader, and the pages after a finished attack, because the saved answers can't lend money.

**Speed.** [lighthouse.ts](lighthouse.ts) measures five pages with Lighthouse 13.9.1 as an emulated phone, three runs each, on an uncompressed copy. Lowest performance [before](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52294740134), [after](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52296634389) and [once more](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52299838514): overview 100, **73**, **84**; lock 78, 90, 93; check 86, 94, 94; live 73, 86, 88; proof 85, 94, 94. **The start page was slow at its first load both times after,** and 100 at the others. Accessibility and best practices were 100 throughout, and SEO went from 91 to 100.
