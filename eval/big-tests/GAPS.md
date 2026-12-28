# When the price feed goes silent

As long as the real price stands still, a lie of every price source pays only when no true price is left in what the feed hands out. So what does a feed hand out when prices are missing? We asked Reflector's own code, the file that both of its mainnet feeds run, in a test ledger with prices left out: 5,646 answers, all as we read it in the source. It gives every price of the last 20 rounds, and then one older price, if that is at most 255 rounds old.

Then our new lock judged this feed in front of a real pool's code. All prices here are made up, and every lie is simulated: all sources show twice the true price. Time runs from the first false price to the last one, so 19 rounds are 90 minutes and 21 are 100.

<!-- table -->
| Prices missing | False rounds needed | Minutes | An honest loan passes after |
|---|---:|---:|---|
| None | 21 | 100 | at once |
| 1, five rounds ago | 21 | 100 | at once |
| 10, up to five rounds ago | 21 | 100 | 14 rounds |
| The newest one | 21 | 100 | at once, or 1 round |
| The newest 2 | 21 | 100 | 1 round |
| The newest 10, 19, 20, 100 or 200 | 21 | 100 | 19 rounds |
| The newest 226 to 235, each tried | 21 | 100 | 19 rounds |
| The newest 236 | 20 | 95 | 19 rounds |
| **The newest 237 to 256, each tried, and 300** | 19 | 90 | 19 rounds |
<!-- end -->

If the lie already ran before the gap, it had lasted 145 minutes or longer when it paid, in every row that we tried.

**Where we lose:** after a silence of 19 hours and 45 minutes or more, a lie of 90 minutes is enough. And honest people wait: after ten missing prices it takes 95 minutes until the lock lends again.

**Why the lock asks for 18 earlier prices.** With 9, honest people would wait only 5 minutes after ten missing prices. But after a silence of 20 and a half hours a lie of 45 minutes would be enough. We fixed how to choose before we knew the feed's answer, and [the rules](RULES.md) tell the whole path.

**Three set-ups, one answer.** The pool's own price and the second source came from

1. stand-ins that never fall silent, with Blend's pool code,
2. Reflector's code as well, silent at the same time as the judged feed,
3. the same, through a price adapter that runs on mainnet, with the code of the pool that uses it.

All three need the same number of false rounds, on the lock's source and on its built file (`3e0ff529…`). One thing differs: if the pool itself reads the silent feed, it has no price in that moment, so nobody borrows until the next round.

**What a loan costs there.** Memory for an ordinary loan on built files: 8.5 MB, 8.3 MB and 10.8 MB in the three set-ups. The most of all rows was 26.8 MB, of the 41.9 MB that the network allows. Much of that is our test ledger, which grows with every round.

All rows, also with 9 and for the lock without the new rule: [what the test printed](results/gaps.txt). `node eval/big-tests/gaps.ts` checks this page and [gaps.json](gaps.json) against it. To repeat the test, with Rust: `bash eval/big-tests/feed.sh <empty folder>`. The feed's code can change, and other feeds may do something else.
