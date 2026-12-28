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

By our own rules the first two rounds failed. In the third, one visitor's Firefox couldn't read the main network, on the check page and for three claims on the proof page. The fault was in our test, which handed Firefox an answer it had failed to unpack. By the rules that round failed too. The fourth passed: every visitor finished every step. So did the fifth, on the site that is online. This is its table. The ten came 25 seconds apart, waited on the door page, and pressed the big button within 8 seconds.

| Visitor | Steps passed | Start page usable after | Big button: from the press to the true result | Of that, waiting for a turn | Errors in the console |
|---|---|---|---|---|---|
| Chromium, big screen | 10 of 10 | 0.3 s | 56 s | 15 s | 0 |
| Firefox, big screen | 11 of 11 | 0.5 s | 33 s | 0 s | 0 |
| Chromium, Pixel 7 | 10 of 10 | 0.2 s | 33 s | 0 s | 0 |
| Chromium, phone on slow 3G | 10 of 10 | 6.9 s | 128 s | 10 s | 0 |
| Chromium, keyboard only | 10 of 10 | 0.2 s | 51 s | 15 s | 0 |
| WebKit, big screen | 10 of 10 | 0.6 s | 55 s | 15 s | 0 |
| WebKit, iPhone 15 | 10 of 10 | 0.6 s | 51 s | 15 s | 0 |
| WebKit, iPad | 11 of 11 | 0.3 s | 52 s | 15 s | 0 |
| Firefox, small laptop | 10 of 10 | 0.4 s | 34 s | 0 s | 0 |
| Chromium, text at 200%, reduced motion | 10 of 10 | 0.2 s | 51 s | 15 s | 0 |

Two of them came back and pressed again, also with a true result. No text was cut off or covered, no link that we checked was dead, and the Tab key reached everything.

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
- *Things out of place.* On a tablet the door page was 86 pixels too wide and the check page 132. The live page was too wide on phones. Two links on the start page led nowhere.
- *Our own plan.* The first round was meant for ten. Three of them needed a Mac, and GitHub gave us none for 15 minutes. The other seven pressed within 25 seconds instead of ten.

**Only looking.** Twice the ten walked through the next version without pressing the attack buttons, at 21:09 and 23:25 UTC. The second time they came 25 seconds apart, and nine finished every step. For Firefox on the big screen, GitHub answered 503 when the page asked for the newest count of the attack log. The page said that it couldn't read the count, and the rest of the tour worked.

The logs of all rounds are in [scripts/ten-visitors/runs](../scripts/ten-visitors/runs). This counts one again, and asks the test network about every transaction: `node scripts/ten-visitors/visitors.ts table scripts/ten-visitors/runs/2026-12-28-0131-online`. It needs `npm ci` in packages/sdk and in scripts/ten-visitors.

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

**What each one does.** The tour of [JUDGE.md](../JUDGE.md): the start page, the recorded attack, the door page, "Try to rob both pools", the attack log, one pool checked by its address, the live page and its button, the claims on the proof page, the slider on the policy page, the limits. Two of them come back afterwards and press the big button again. Since 28 December the start page has a part "Who needs it?", and the check page answers about the lock before the emergency stop. A visitor now has to find that part and both answers. Two of them, chrome and iphone, also press "BLNT Fixed" on the check page and wait for the whole answer. At the end they open the emergency stop's page from the last line of the start page and play its dry run.

**The same moment.** All ten press "Try to rob both pools" within ten seconds. The first job of a run names a ledger of the test network that doesn't exist yet and waits for it. Its hash decides who presses when, and which two come back. So nobody can pick a lucky order.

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
