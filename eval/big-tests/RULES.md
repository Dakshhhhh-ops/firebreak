# Big tests: the rules, written before the first result

Written on 28 December 2026 and pushed before any of these tests ran. A change after that gets a dated note at the end.

**The questions.** On every price that we have saved, how often would the lock's price rule refuse, and how often wrongly? Was there a moment in 13 months at which a sudden lie of every price source would have paid? What do honest people lose? Do our tests notice a mistake in the contracts that nobody chose by hand?

**What we knew before.** We chose the rule and its numbers, and had already counted [its refusals](../README.md) on most of these prices. We knew from [98 settings](../settings/README.md) that looser ones close less often. From the tests of the [worst-price rule](https://github.com/Dakshhhhh-ops/firebreak/blob/worst-price/docs/WORST-PRICE.md) we expect that a lie which fills its whole window of 20 rounds pays. So these tests are not blind. New is that they leave out no moment.

## The prices

Every price in `crates/backfill/data`, November 2025 to December 2026: Reflector's feed of Stellar's exchange, its feed of large exchanges, and the feed of one issuer for its own three tokens. A **moment** is one asset on one feed in one round, five minutes long, with a price. About 4.3 million. Until late February 2026 the first feed repeated the last price when nothing traded, so we also say how many differ from the one before. Neighbouring moments are alike. They are not independent samples, and we give no error margins that pretend it.

Not used: RedStone's and Chainlink's prices, because they come at irregular times and the rule wants five-minute rounds.

## 1. Every saved price

- **One unit:** one real price, judged by the rule with the prices before it. No second source.
- **Runs on:** `decide()` from `firebreak-core`, the function that the contract calls, built natively.
- **Counts:** passes, refused, can't be judged. Then the same for the 98 settings of [eval/settings](../settings/RULES.md). For 25 and 38 earlier prices a wrapper picks the middle one, as there.
- **A wrong refusal:** the four bad prices that we had checked by hand are right refusals. **Every other refusal counts as wrong**, although some were surely right. Where the same asset had a price on another feed at that moment, we also say how often it agreed with the refused price within 6.9%. Those are wrong for certain.
- **The other side:** for each setting also a lie on the judged feed alone, for one round, at every moment: 1.05, 1.1, 1.2, 1.5 and 2 times too high or too low. How often does it pass?
- **If it goes badly:** if more than 1 in 100 prices is refused, or another setting is better on both sides, the page says so in its first lines. We don't change the setting.

## 2. A sudden lie at every moment

- **One unit:** one simulated lie: one moment, one false factor, one number of rounds. **Every** source shows the true price times 1.1, 1.2, 1.5, 2, 10 or 100 for 1 to 25 rounds, or divided by it, for a token that is borrowed. In the last of these rounds somebody asks for the largest loan. 300 lies at each moment that has 20 earlier rounds and enough after it, about 1.3 billion.
- This is a grid. A thousand million sounds like more than it is: lies next to each other mostly give the same answer. So we always give the number of moments beside it.
- **Four locks:** the present one and the one with the worst-price rule, each with a policy that refuses every jump, and with one that lets the second source decide, as in our pool on testnet.
- **What we count:** the loan, against what the collateral was truly worth at that moment. The truth is the newest real price of the same feed. We use Blend's factors most friendly to a thief that we have seen in a real pool, 0.95 and 0.95. A lie **pays** if the loan is worth more than the collateral.
- **Failure:** with the worst-price rule, a lie of fewer than 20 rounds pays. We say at how many moments, and why. For the present lock we expect that nearly every large lie pays when the second source decides, and we show that number beside it.
- **Window:** the last 20 five-minute periods. If a price is missing there, the window is shorter. Reflector's published code looks further back over a gap, which helps the lock. We take the case that is worse for it.
- **Runs on:** `decide()` as above, and for the worst-price rule on a copy of its arithmetic. Test 4 compares the copy with the contract.
- No amounts for real pools, and no asset by name. A list of moments at which a lie would have paid is a list for thieves. Totals only.

## 3. An honest loan at every moment

- **One unit:** one simulated honest loan at true prices: at every moment of test 2, against the asset and of the asset, with 50, 80, 90, 95, 99 and 100% of what Blend allows. Twelve loans at each moment, about 50 million. The second source agrees.
- **Failure:** every refusal is one. There is no limit that we call good. The page shows the share for each size and lock, the largest beside the smallest.
- **Runs on:** the same as test 2.

## 4. The same on the contract itself

- **One unit:** one request for a loan, sent to the lock in front of Blend's own pool code, and answered. Set-up, prices and repayments don't count.
- **What:** moments, factors, rounds and policies of tests 2 and 3, drawn at random. The copy names the largest loan that must pass. The contract is asked for one part in a million less, which has to pass, and one part in a million more, which has to be refused. The present lock is its deployed file. The lock with the worst-price rule is its contract source at commit `5055ffd`, built natively, since only that runs fast enough here.
- **At least 1,000,000 requests.** Moments at which test 2 found that a short lie pays are asked as well, up to 20,000 of them, and counted apart.
- **Seed:** from the hash of mainnet ledger 66234500, which doesn't exist yet.
- **Failure:** one answer that differs from the copy. Then tests 2 and 3 are wrong until we know why. We publish the case.

## 5. Mistakes that nobody chose

- **One unit:** one small mistake that the public tool `cargo-mutants` makes by itself in the rule library, the policy engine, the guardian, the lock, and the new lines of the worst-price rule. For example `<` becomes `<=`, or a function returns nothing.
- **Failure:** our tests stay green with the mistake in. Each such miss is listed, with a reason or with "a gap in our tests". Mistakes that don't compile don't count. Endless loops are noticed, but counted apart.
- The contracts stay as they are, whatever comes out.

## For all of them

1. Numbers of different tests are never added up.
2. A job that breaks off is listed, and runs again with the same input. The counting script fails if one is missing.
3. A failure is published with its exact case, unless the case would name a real asset. Then without the name.
4. "Simulated" stands next to every attack and every loan.
5. If a test can't finish by 29 December 2026, 08:00 UTC, we say how far it came.

---

**28 December 2026, 11:30 UTC, before the first run.**

- **Our guess for test 2:** with the worst-price rule, a lie of fewer than 20 rounds pays at some moments, at far fewer than one in a hundred. We expect to publish a number above zero.
- **The ugly number we expect in test 3:** with the worst-price rule, most loans at 100% of what Blend allows are refused, because the price was almost always a trace lower once in the last 95 minutes. At 80% and less we expect well under 1 in 100.
- **First a small slice.** Every 100th moment goes through tests 1 to 3, and at least 100,000 random cases go through the copy and the contract, before anything runs in full. Among them are cases made up for the edges: gaps, fewer than 9 and fewer than 19 earlier prices, lies of exactly 19 and 20 rounds, very small and very large prices. One disagreement stops everything until it is explained. These cases are counted apart from test 4.
- **Test 2 publishes totals only.** At which moments a lie would have paid, and why, goes to the owner and into no file or log here. This replaces "and why" in the rules above. If test 4 finds a difference, its log names only the number of the draw.
- **Groups:** tests 1 and 3 also show three groups: the 11 assets that [the published table](../README.md#which-assets-the-rule-fits) calls "fit", the others on that feed, and the two other feeds. Test 2 shows none.
- The four bad prices that count as right refusals include a round that repeats the same bad price.
- If time runs short, test 2 gets smaller first, and test 4 never.

**28 December 2026, 12:10 UTC, before the first run of test 6.** Asked for later, so written later. A small slice of tests 1 to 3 had run by then, and we knew it.

## 6. Which method stops which lie

- **One unit:** one simulated lie at one moment, against one method. Every kind below at every moment with 20 earlier rounds and 60 after it (changed later, see the note of 15:03 UTC), with a false price 1.2, 1.5, 2, 10 or 100 times too high (the collateral) or too low (the debt). The climbs have one factor.
- **Stopped** means refused, or lent no more than the collateral is truly worth at the factors kindest to a thief (test 2). Without a check every one of these lies pays, or it doesn't count.
- **The methods. The first three are our own models of an idea, not anybody's product:**
  - *No check:* the newest price of source A.
  - *A guard on one feed:* A's newest price, refused if it is older than 15 minutes or more than 10% from the round before ([our port](../../crates/backfill/src/blend.rs)).
  - *A median of three:* the middle one of the newest prices of A, B and C. Refused if one is older than 10 minutes, or if the highest and the lowest are more than 6.9% apart, the limit that our lock has for its second source. It looks at no earlier price.
  - *Our old lock:* A is judged, B is the second source. *Our new lock:* the same with the worst-price rule. Both as in our pool on testnet, where the second source decides after a jump. The other policy, which refuses every jump, stands below the table.
- **The kinds:** A alone lies for 1 round, and for 20. A and B lie, C doesn't, for 1 and for 20. All lie for 1, 10, 19 and 20. All climb by 1% a round for 60 rounds, and by 5% for 20. A alone climbs by 1% for 60. All stand still with new time stamps while the real price moves by the factor within 60 rounds. All stop, and 20 minutes later somebody uses the last price, after the real price has moved by the factor. All are silent for 10 rounds and then lie for 10. All are silent for 20 and then lie once.
- **Honest loans** stand in the first rows, at 80% and at 100% of what Blend allows. B and C then say the same as A. Real sources differ a little, so the median and our locks would refuse a few more than this shows.
- **We expect to look bad** in some rows: the median stops two lying sources of three and our old lock doesn't. Nothing here stops sources that all lie for 20 rounds, climb slowly or stand still. We keep these rows.
- **Runs on:** the copy, `decide()` for our locks.

**28 December 2026, 12:40 UTC. Added after the first results, because of them.** The first results are those of a slice, every 500th moment, and of a private count of all moments.

- **Our guess was wrong.** We wrote "far fewer than one in a hundred" moments. With the window as we had defined it, a lie of fewer than 20 rounds pays at 2.2% of the moments of the slice. Nearly all of them come from gaps: with fewer prices in the window, fewer false ones fill it. This result stays and is published.
- **What the feed really does.** So we asked what Reflector's deployed code hands out over a gap. Before the answer we fixed what follows from it. If it gives the last 20 prices however old they are, the lock keeps asking for at least 9 earlier prices. If it gives only those of the last 20 periods, or if we can't prove it, 18. The answer was neither: it gives the prices of the last 20 periods and then one older price, if that is at most 255 periods old. One true price is enough for the lock. But after a silence of more than 21 hours there is none, and with 9 a lie of 10 rounds pays. So the number is **18**. After such a silence it takes 19 false rounds. [The test](the-feed.rs) runs Reflector's own file.
- **New main numbers for tests 2, 3 and 6:** the feed as deployed, and at least 18 earlier prices. For the feed of the issuer, whose code we don't know, only the last 20 periods. Beside it: 9 and 19, and the first way with 9.
- **A full feed gives 21 prices**, so here a lie has to fill 21 rounds. We show 20 and 21 to 25 apart.
- **Also by time.** If the whole feed is silent in the middle of a lie, it can last longer than 95 minutes and still be under 20 rounds. So we also count the lies that began less than 95 minutes before the loan. For those that pay we count the two reasons: no true price was handed out, or one was and the real price had moved. For the second we give the size of the gain.
- **Test 6** gets three more kinds: all lie for 21 rounds, and a silence of 256 rounds with 10 and with 19 false ones after it.
- **Test 4** asks the contract about both ways, half of the draws each, with at least 18 earlier prices. "Short" moments are those of the deployed way.
- **Test 5**, and the line coverage that stood here as test 7 for half an hour, moved to their own page.

**28 December 2026, 14:00 UTC. After the gap test, and after the first of the full runs.**

- **A correction.** "A silence of more than 21 hours" above is wrong. Measured one by one: with 18 earlier prices, 237 missing rounds are enough, 19 hours and 45 minutes. With 9 it begins at 246, 20 and a half hours.
- **How we count minutes, everywhere:** from the first false price to the last one. 10 rounds are 45 minutes, 19 are 90, 20 are 95, 21 are 100.
- **The gap test got two more set-ups**, pushed before their answer: the pool and the second source read Reflector's code too, once directly and once through a price adapter that runs on mainnet. We expected the same number of false rounds. [GAPS.md](GAPS.md) has the result.

**28 December 2026, 14:45 UTC. Added after the full results of tests 2, 3 and 6.**

- **How long the stricter policy stays shut.** One unit is a pause: from the first saved price that is refused as a jump to the next one that passes. We count the pauses, the middle one and the longest, over all assets together. The reason: test 6 shows what refusing every jump stops, and without this number it looks better than it is. Counted by [try.ts](try.ts), on every saved price.
- We keep our setting, whatever this says. We chose it before, and these are prices that we already knew.

**28 December 2026, 15:03 UTC. A correction to test 6, found while somebody else read the code.**

- **Which moments count.** Section 6 says "20 earlier rounds and 60 after it". That was right for the first slice, where the 60 included the moment itself. Since 12:40 UTC the program asks for 274 rounds after the moment, because the longest of the added kinds needs them: 256 silent rounds and 19 false ones. We changed the program then and forgot to say it here.
- **What we had seen by then:** the results of the first slice of test 6, 8,628 moments, but nothing of the added kinds.
- **What it changes:** test 6 counts 4,303,291 moments, test 2 counts 4,311,041. The difference is 7,750: 31 of the 50 price series lose their last 250 moments. The other 19 had no price there. With the old rule test 6 would have counted 4,309,956. All kinds of lies and all methods in it use the same moments.
