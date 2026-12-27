# Ten simulated visitors at the same moment

Several people may open [the site](https://firebreak-stellar.vercel.app) in the same hour and attack the same two test pools. So we send ten simulated visitors at once and look at what each of them gets. They are programs that we run, in real browsers on GitHub's machines. This is a test of the site. It doesn't show that anybody wants it.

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

**What each one does.** The tour of [JUDGE.md](../JUDGE.md): the start page, the recorded attack, the door page, "Try to rob both pools", the attack log, one pool checked by its address, the live page and its button, the claims on the proof page, the slider on the policy page, the limits. Two of them come back afterwards and press the big button again.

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
