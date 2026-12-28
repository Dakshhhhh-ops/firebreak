# Ten simulated visitors at the same moment

Several people may open [the site](https://firebreak-stellar.vercel.app) in the same hour and attack the same two test pools. So we send ten simulated visitors at once and look at what each of them gets. They are programs that we run, on browser engines on GitHub's Linux machines. The phones are screen sizes and settings, not real phones. This is a test of the site. It doesn't show that anybody wants it.

## What came out

| Round | Site | Big button: true result at the first press | Live page: finished within three presses |
|---|---|---|---|
| 27 Dec 2026, 20:18 UTC, disturbed | online then | 4 of 7 | 2 of 7 |
| 27 Dec 2026, 21:32 UTC | online then | 9 of 10 | 2 of 10 |
| 27 Dec 2026, 21:51 UTC | next version, before it went online, with new test pools | 10 of 10 | 10 of 10 |
| 27 Dec 2026, 22:48 UTC | the same, one small repair later | 10 of 10 | 10 of 10 |
| 28 Dec 2026, 01:31 UTC | online since 01:12 UTC, commit d86ba5d | 10 of 10 | 10 of 10 |
| 28 Dec 2026, 03:01 UTC | online since 02:31 UTC, commit 6d38dcd | 10 of 10 | 10 of 10 |
| 28 Dec 2026, 04:49 UTC, **passed** | online since 04:29 UTC, commit 5ec51a1 | 10 of 10 | 10 of 10 |
| 28 Dec 2026, 08:36 UTC, **passed** | online since 08:17 UTC, commit 303f4c6 | 10 of 10 | 10 of 10 |

**The last two rounds passed by our own rules: every visitor finished every step.** The six before them did not. In the first two, the big button or the live page failed. In the third, one visitor's Firefox couldn't read the main network. That fault was in our test, which handed Firefox an answer it had failed to unpack.

In the next three, everybody got a true result at both buttons, but the dry run of the emergency stop stood still in Safari's engine: at 22:48 and 01:31 for three of the ten visitors, at 03:01 for one of the two who tried it. It showed the pause sign and stayed on its first picture. Pressing the button moves the picture under the resting mouse. Safari's engine reports that as a mouse move, and the page then waits, as it does when somebody points at the picture. On a real iPhone we haven't tried it.

We first published the rounds of 22:48 and 01:31 as passed. That was wrong. Our check only asked if some text had changed, and the pause sign was enough. The screenshots showed the truth. The check now waits for the second picture. [A test of the cause](https://github.com/Dakshhhhh-ops/firebreak/blob/ab98881398de95210327efcbdd7dbcca0dccd8ae/scripts/ten-visitors/runs/2026-12-28-0316-dry-run-stands-still/trouble.json) shows the dry run standing still in all three visitors with Safari's engine, and moving in all three once such empty mouse moves are ignored. The page ignores them since 04:29 UTC. In both rounds since then, the two visitors with Safari's engine who tried the dry run saw it move.

This is the table of the last round. The ten came 25 seconds apart, waited on the lock page, and pressed the big button within 8 seconds.

| Visitor | Steps passed | Start page usable after | Big button: from the press to the true result | Of that, waiting for a turn | Errors in the console |
|---|---|---|---|---|---|
| Chromium, big screen | 13 of 13 | 0.3 s | 31 s | 0 s | 0 |
| Firefox, big screen | 11 of 11 | 0.4 s | 28 s | 0 s | 0 |
| Chromium, Pixel 7 | 10 of 10 | 0.2 s | 35 s | 0 s | 0 |
| Chromium, phone on slow 3G | 10 of 10 | 6.9 s | 144 s | 15 s | 0 |
| Chromium, keyboard only | 10 of 10 | 0.2 s | 57 s | 22 s | 0 |
| WebKit, big screen | 11 of 11 | 0.5 s | 55 s | 20 s | 28 |
| WebKit, iPhone 15 | 12 of 12 | 1.1 s | 60 s | 22 s | 0 |
| WebKit, iPad | 10 of 10 | 0.3 s | 29 s | 0 s | 0 |
| Firefox, small laptop | 10 of 10 | 0.6 s | 56 s | 22 s | 0 |
| Chromium, text at 200%, reduced motion | 10 of 10 | 0.2 s | 28 s | 0 s | 0 |

Of the 28 errors, 27 come from one public server of the main network, which refused this visitor because of too many requests from GitHub's address. The page asked its spare server and got its answer. The other one is a file on GitHub that answered 503 once. On the proof page all 17 claims passed for each of the ten. Two visitors came back and pressed again, also with a true result. No text was cut off or covered, no link that we checked was dead, and the Tab key reached everything. In the round of 03:01, the saved log says 12 of 12 for the iPhone. It was 11, because the weak check wrote that log.

After the mistake with the dry run we looked at our other checks for the same weakness. The last two rounds ran with the stricter ones.

- *The slider on the policy page.* We only knew that the slider moved, not that the rule ran again. The check now compares the results below it. In the first six rounds, this step is not proven. In a walk through our own copy of the site at 03:35 UTC, without the attack buttons, the rule found two incidents instead of one for all ten visitors.
- *The live page.* We believed its sentence that all steps ran. Now the test network is asked too. For the last six rounds it confirms the bad price and the refused loan of all ten visitors.
- *The limits page.* The check could have taken the heading of the page before it. It now waits for the new one.
- *The proof page.* The check now also counts the answers that the networks' servers gave: at least 41 for each visitor on that walk.

On the same walk the stricter check found the dry run standing still for both visitors with Safari's engine who tried it, as it should.

**Broken on purpose.** One simulated visitor at a time, while something around the site fails.

| Cases | The site before | Next version |
|---|---|---|
| Eight that leave the test pools alone, such as a server that never answers | 3 of 8 as they should be | 8 of 8 |
| Ten on the test pools, such as a lost line or a visitor who leaves while the price is wrong | not tried | 10 of 10 |

We ran the sleeping phone twice. The first time the browser had not really put the page to sleep, so that run doesn't count. The second time it slept for 70 seconds, made the price jump again by itself, and ended with a true result after 111 seconds.

**What broke on the way, and what we changed.**

- *Visitors spoiled each other's attacks.* Everybody shares the same pools and the same test price. One visitor set the price back while another was in the middle. Now both pages wait for their turn, and start over by themselves when somebody was quicker.
- *A sentence nobody can use.* The slow phone read `it answered "failed"`. An iPhone read "preflight queue full; retry later" on the live page, from a busy server of the test network. The first now has words, and the second is asked again.
- *Waiting without end.* When the test money service or the test network never answered, the page waited for ever. Now there is a time limit, and a sentence.
- *An empty page*, when one file of the site didn't arrive. Now there is a page that says so, with a button.
- *Things out of place.* On a tablet the lock page was 86 pixels too wide and the check page 132. The live page was too wide on phones. Two links on the start page led nowhere.
- *Our own plan.* The first round was meant for ten. Three of them needed a Mac, and GitHub gave us none for 15 minutes. The other seven pressed within 25 seconds instead of ten.

**Only looking.** Twice the ten walked through the next version without pressing the attack buttons, at 21:09 and 23:25 UTC. The second time they came 25 seconds apart, and nine finished every step. For Firefox on the big screen, GitHub answered 503 when the page asked for the newest count of the attack log. The page said that it couldn't read the count, and the rest of the tour worked.

The logs of all rounds are in [scripts/ten-visitors/runs](https://github.com/Dakshhhhh-ops/firebreak/tree/ab98881398de95210327efcbdd7dbcca0dccd8ae/scripts/ten-visitors/runs). This counts one again, and asks the test network about every transaction: `node scripts/ten-visitors/visitors.ts table scripts/ten-visitors/runs/2026-12-28-0836-online`. An older round is one `.jsonl` file: `visitors.ts unpack <file>` makes its folder again. It needs `npm ci` in packages/sdk and in scripts/ten-visitors.

## The rules, written before the first run

**Who comes.**

| Visitor | Browser and screen |
|---|---|
| chrome | Chromium, 1920 x 1080 |
| firefox | Firefox, 1920 x 1080 |
| safari | WebKit, the engine of Safari, 1920 x 1080 |
| iphone | WebKit with the screen and touch of an iPhone 15 |
| android | Chromium with the screen and touch of a Pixel 7 |
| tablet | WebKit with the screen and touch of an iPad |
| laptop | Firefox, 1280 x 600 |
| slow | Chromium, a phone on a slow 3G line: 400 kbit/s, and 2 seconds until an answer starts |
| keyboard | Chromium, no mouse, only the keyboard |
| large-text | Chromium, text at 200% in the browser's settings, reduced motion |

**What each one does.** The tour of [JUDGE.md](../../JUDGE.md): the start page, the recorded attack, the page where a visitor plays the thief, "Try to steal" with both price sources lying, the attack log, one pool checked by its address, the live page and its button, the claims on the proof page, the slider on the policy page, the limits. Two of them come back afterwards and press the big button again. Since 28 December the start page has a part "Who needs it?", and the check page answers about the lock before the emergency stop. A visitor now has to find that part and both answers. Two of them, chrome and iphone, also press "BLNT Fixed" on the check page and wait for the whole answer. At the end chrome, iphone and safari open the emergency stop's page from the last line of the start page and play its dry run, which has to reach the second picture by itself. On the proof page as many claims must pass as the button names, none may fail and none may stay unchecked.

**The same moment.** All ten press "Try to steal" within ten seconds. The first job of a run names a ledger of the test network that doesn't exist yet and waits for it. Its hash decides who presses when, and which two come back. So nobody can pick a lucky order.

**What a press can come to.**

- *True result.* One pool paid, the other refused, and the test network says the same about every linked transaction: who sent it, what it was answered, and what was paid.
- *Told to try again.* A sentence says what happened and what to do, and the button works again. The visitor then presses again, three times at most.
- *Failure.* Everything else: a number or a word that the network doesn't confirm, a sentence nobody can use, or no end within four minutes.

**The run fails** if one press is a failure, if a visitor has no true result after three presses, or if a step of the tour can't be finished. We also count, and publish: errors in the browser's console, requests that failed, text that is cut off or lies on other text, links that lead nowhere, things the keyboard can't reach, the time until a page can be used, the time until the result, and the time spent waiting for a turn.

**Trouble on purpose.** In a second kind of run we break something around the site and look at what one visitor sees. These rules were written before the first of those runs.

- *The test money service* refuses, needs 40 seconds, or never answers. *The test network* refuses, is overloaded, or never answers. The visitor must be told within four minutes, and a press after the trouble must give a true result.
- *The visitor* loses the line for a minute, sleeps the phone, loads the page again, or opens two tabs. No press may be a failure.
- *Somebody leaves* while the price is wrong, or while the live page's pool is stopped. The next one, who comes at once, must get a true result without help.
- *The prices* are more than a day old. The page must write fresh ones and then give a true result.
- *Something else is missing:* the main network's servers, the newest count of the attack log, or one file of the site. The page must say so. An empty page is a failure.

**What is not like real life.** The ten share two internet addresses, so a server that limits each address may turn them away sooner than ten people. Eight of the ten read the main network from another public server than usual, because other programs of ours need that one. WebKit is Safari's engine, not Safari.

Every run is published, also the bad ones.

## Every page, for everybody

[pages.ts](pages.ts) opens every page of the site, also the two that nothing links to, in three browser engines: Chromium, Firefox, and WebKit, the engine of Safari, with an iPhone's size and touch. It runs [on GitHub](../../.github/workflows/pages.yml) at every push to main, against a copy of the site built there. It looks at five things:

- Accessibility, with [axe-core](https://github.com/dequelabs/axe-core): WCAG 2.2, levels A and AA, and axe's own advice.
- The keyboard alone, in Chromium and Firefox: every link and button is reached and marked, nothing holds the visitor, and the main button works.
- No scrolling sideways at 360 pixels, with every folded part open.
- The menu closes with the Escape key, and its links work under a finger.
- Nothing moves if the visitor has asked for less motion.
- No error in the console.

Then it plants nine faults, one at a time, and fails if it misses one. Stellar's servers are answered from [a file](answers.json.gz), so a busy network can't fail the check.

| 28 December 2026 | Critical | Serious | Moderate | Minor |
|---|---|---|---|---|
| [First run, 12:03 UTC](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52290855150), without Firefox | 9 | 406 | 1 | 2 |
| [After the repairs, 12:49 UTC](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52298422685), with Firefox | 0 | 0 | 0 | 0 |

The nine critical ones were faults of the check itself: it could not take a picture of a very long page, and it did not see what some buttons do. Of the serious ones, 370 had one cause: links to the block explorer had a name for screen readers without the text that is on the screen. Another 35 were two pages that became too wide on a phone when a folded part was opened, one of them by 939 pixels. The last one was a drawing difference that nobody can see. Firefox then showed five pages that were 2 pixels too wide.

axe-core could not judge the contrast of about 65 places, where something lies behind the text. So we measured every visible text of the twelve pages once in Chromium, at two widths, against the pixels behind it. The lowest contrast was 4.55 to 1, and 4.5 is needed.

**Not checked:** a real iPhone, Safari itself, a screen reader, and the pages after a finished attack, because the saved answers can't lend money.

**Speed.** [lighthouse.ts](lighthouse.ts) measures the five main pages with Lighthouse 13.9.1 as an emulated phone, three runs each, on the same copy, whose files are not compressed. Lowest value first, then all three.

| Page | Performance before | Performance after | Accessibility, both times | Best practices, both times | SEO before | SEO after |
|---|---|---|---|---|---|---|
| overview | **100** (100, 100, 100) | **73** (73, 100, 100) | **100** (100, 100, 100) | **100** (100, 100, 100) | **91** (91, 91, 91) | **100** (100, 100, 100) |
| lock | **78** (78, 78, 78) | **90** (90, 91, 92) | **100** (100, 100, 100) | **100** (100, 100, 100) | **91** (91, 91, 91) | **100** (100, 100, 100) |
| check | **86** (86, 86, 86) | **94** (94, 94, 94) | **100** (100, 100, 100) | **100** (100, 100, 100) | **91** (91, 91, 91) | **100** (100, 100, 100) |
| live | **73** (73, 74, 74) | **86** (86, 88, 86) | **100** (100, 100, 100) | **100** (100, 100, 100) | **91** (91, 91, 91) | **100** (100, 100, 100) |
| proof | **85** (85, 86, 85) | **94** (94, 94, 94) | **100** (100, 100, 100) | **100** (100, 100, 100) | **91** (91, 91, 91) | **100** (100, 100, 100) |

[Before](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52294740134), [after](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52296634389). The 73 of the start page came from the very first load on that machine, whose processor was busy for 1.7 seconds. [Once more, at 12:58 UTC](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52299838514): performance was **84** (84, 100, 100), **93** (95, 93, 95), **94** (94, 94, 94), **88** (88, 89, 88) and **94** (94, 94, 94) in the order of the table, and everything else 100. The start page was slow at the first load again. The two changes: the foot of the page no longer jumps while a page loads, and there is a robots.txt.
