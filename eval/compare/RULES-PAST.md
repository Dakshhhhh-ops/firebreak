# The lock judges the majority feed itself: rules, written before the run

**Added on 28 December 2026 after the first results were seen.** In the [test with three sources](RULES-THREE.md) the pool with both, majority feed and door, lent nothing any more once source A had ended. The feed went on, but the door judged A alone. Here the door judges the feed instead. We published this file before this run. We knew the results of the other pools when we wrote it.

## The new pool

| Pool | Where its prices come from | What else |
|---|---|---|
| **Majority feed, and the door judges the feed** | The majority feed of A, B and C | The door's first source is that feed. B and C are its second sources, as before |

The door needs older prices from its first source, and our feed gives none. So a small contract in front of it, [`past.rs`](../../crates/compare/src/past.rs), gives them: the older prices of the source whose price the feed gives at that moment. If A ends, that is B with B's own past. The pool and the door both read this contract. It exists only in this simulation, and it is not what `node scripts/new-pool.ts --with-feed` sets up. The door and its engine are unchanged.

It asks more of the sources: A and B both have to keep their older prices. Reflector's feeds do. All three sources in this test are our stand-ins, which do too. We didn't check whether the issuer's real feed does.

**The door's second source is no independent voice here.** The door refuses to work without one. But the feed has already counted B and C.

Everything else is as in the test with three sources: the same twelve stories, people, draws and counts. No loan cost is measured, because there is no built file of the new contract.

## What we expect

- A wrong for ten minutes, or A or B gone for good: nothing is lost, and honest loans go on.
- A silent for an hour: loans go on during the silence. When A comes back, the feed takes A again. A's past then has a hole, so the door refuses for about 40 minutes.
- A climbs alone: loans go on while A is outvoted. When A comes back to the right price, its past is still full of false prices, so the door refuses for about 50 minutes.
- A and B wrong together: about the same loss as with the door that judges A.
- B and C wrong: the feed gives the false price. B's own past shows the jump, so no loan goes out. A false liquidation does, $40,000, as in every pool that reads this feed.

## What would speak against it

- More money leaves than from the pool with the majority feed and the door that judges A, in any story.
- It refuses honest loans longer than that pool, in any story.

We publish every line, whatever it says.
