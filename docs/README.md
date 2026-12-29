# Which page answers which question

The [README](../README.md) is the short version. You need the pages below only for a closer look. In the code, and in file names, the lock is called `door`, after its contract `firebreak-door`. The switch is its helper contract for pools that are already open. The emergency stop is an older, separate tool: it ends new loans after a bad price, and a prepared attacker [can be faster](RACE.md). We are not the other Stellar project called Firebreak.

| Your question | Page |
|---|---|
| Can I try it in five minutes? | [Judge guide](../JUDGE.md) |
| Where does a number come from, and how do I check it? | [CLAIMS.md](../CLAIMS.md) |
| What is open or unsafe? | [SECURITY.md](../SECURITY.md) |
| How do I beat it? | [HOW-TO-BEAT-FIREBREAK.md](HOW-TO-BEAT-FIREBREAK.md) |

**The lock**

| Your question | Page |
|---|---|
| Are the second price sources independent? What if one fails? How often does it refuse honest people? | [SOURCES.md](SOURCES.md) |
| I build on Soroban. How do I add Firebreak without reading the whole repo? | [INTEGRATE.md](INTEGRATE.md): a Blend pool, your own contract, or your app |
| I own a pool. Should it take the lock: steps, cost, what changes for whom, how to leave? | [ADOPT.md](ADOPT.md), one page |
| How do I put the lock in front of my pool, and take it out? | [NEW-POOL.md](NEW-POOL.md), one command |
| I am opening a pool. What do I do? | [Test your plan](https://firebreak-stellar.vercel.app/#/plan) in the browser, then [NEW-POOL.md](NEW-POOL.md) |
| How many honest loans does it refuse? | [HONEST-LOANS.md](HONEST-LOANS.md) |
| What would the pool I plan do at a missing, old or false price, with or without the lock? | [The quick test](https://firebreak-stellar.vercel.app/#/plan) in the browser, or [TEST-YOUR-POOL.md](TEST-YOUR-POOL.md), one command |
| Can GitHub check my pool's settings in every pull request? | [TEST-YOUR-POOL.md, three lines to copy](TEST-YOUR-POOL.md#check-it-on-every-pull-request) |
| Who is it for first, and what speaks against it? | [FIRST-MARKET.md](FIRST-MARKET.md) |
| Who needs it, and does it fit my open pool? | [WHO-NEEDS-IT.md](WHO-NEEDS-IT.md) |
| How does it work, and what are all its limits? | [DOOR.md](DOOR.md) |
| Isn't a better price feed enough? | [WHY-NOT-A-FEED.md](WHY-NOT-A-FEED.md) |
| Who else on Stellar relies on a price feed? | [WHO-READS-PRICES.md](WHO-READS-PRICES.md) |
| Which second price source? | [eval/second-sources/README.md](../eval/second-sources/README.md) |
| What if every price source lies at once? | [WORST-PRICE.md](WORST-PRICE.md), and [what that rule costs](../eval/worst-price/README.md) |
| What would it do to the two pools that lend? | [REHEARSAL.md](REHEARSAL.md) |
| My app or script pays out by a price. How do I ask your rule first? | [USE-IT.md, four ways](USE-IT.md) |
| My own contract pays out by a price, without a Blend pool. Can it use the check? | [ANY-APP.md](ANY-APP.md) |
| My app borrows from a pool. What changes? | [DOOR.md, for an app](DOOR.md#for-an-app), and [our library](../packages/adapter/README.md) |

**How it was tested**

| Your question | Page |
|---|---|
| Which transactions show it? | [PROOF.md](PROOF.md) |
| Is it attacked all the time? | [ATTACK-LOG.md](ATTACK-LOG.md) |
| Does the attack on the site still work for a newcomer? | [What our robot found](https://github.com/Dakshhhhh-ops/firebreak/tree/newcomer), every few hours |
| What would its price rule have said to famous thefts? | [Run them again](https://firebreak-stellar.vercel.app/#/famous) in the browser, and [every case](../eval/attacks-elsewhere/README.md) |
| How many simulated lies and requests did it get, and what got through? | [eval/big-tests/README.md](../eval/big-tests/README.md) |
| What would its price rule say to today's real loans? | [The log of new loans](../eval/real-loans/README.md#the-public-log-of-new-loans) |
| What did you try against it? | [DOOR-ATTACKS.md](DOOR-ATTACKS.md) |
| Do the tests notice a mistake in the code? | [scripts/mutants/README.md](../scripts/mutants/README.md) |
| What happens when ten people use a pool for hours? | [TEN-USERS.md](TEN-USERS.md) |
| Does a second program give the same answers? | [MODEL.md](MODEL.md) |
| What is proven for every input? | [crates/firebreak-proofs/README.md](../crates/firebreak-proofs/README.md) |
| What do other people's tools say? | [OUTSIDE-CHECKS.md](OUTSIDE-CHECKS.md) |
| Does the website hold up with ten people on it? | [scripts/ten-visitors/README.md](../scripts/ten-visitors/README.md) |
| What did you test, with what result, and how do I repeat it? | [VERIFICATION.md](VERIFICATION.md) |
| How often is the price rule wrong? | [eval/README.md](../eval/README.md) |

## Earlier versions

The earlier lock compared the newest price with the ones before it and with a second source. When both sources told the same lie, it paid. [Its loans](PROOF.md#the-lock) and [the count of attacks on it](ATTACK-LOG.md) stay public. Before it came the emergency stop:

| Your question | Page |
|---|---|
| How does it work, and how do others compare? | [DETAILS.md](DETAILS.md) |
| What are the exact rules? | [SPEC.md](SPEC.md) |
| Can it win the race against an attacker? | [RACE.md](RACE.md) |
| How would a pool install it, and what does it cost? | [INSTALL.md](INSTALL.md) |
| Why would owners sign that? | [WHY-SIGN.md](WHY-SIGN.md) |
| Who runs the bot, and what if it fails? | [OPERATIONS.md](OPERATIONS.md), [RESILIENCE.md](RESILIENCE.md) |
| I lend in Fixed v2.1. Can I get a warning? | [ALERTS.md](ALERTS.md) |
| Which rule is in which file? | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Where are the older records and the long versions? | [EARLIER.md](EARLIER.md) |
| I want to work on the code | [CONTRIBUTING.md](../CONTRIBUTING.md), and for [the contracts](handoff/contracts.md), [the bot](handoff/bot.md) and [the test network](handoff/chain-tools.md) |
