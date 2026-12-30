// The start page's one line of the shadow watch (#/watch). While the second forward test's running count can be read, it shows that;
// otherwise the one-feed record: the recorder's newest count, or the repo's copy, and how long ago its last round was.
import { useEffect, useState } from "react";
import { count, duration, int } from "../lib/format";
import { committed, ist, istDate, type Newest, type Second, useNewest, useSecond, watch } from "../lib/watch";

const ago = (utc: string, now: number) => duration(Math.max(0, (now - Date.parse(utc)) / 1000));

/** `n`: the count shown. `copy`: it is the repo's copy, because the recorder's newest could not be read. */
export function WatchLineView({ n, from, now, copy }: { n: Newest; from: string; now: number; copy: boolean }) {
  return (
    <p className="heartbeat watch-line" aria-live="off">
      <span className="dot" aria-hidden="true" />
      Running now, on real mainnet data, read-only: lock v3's frozen rule has checked {int(n.rounds)} rounds of XLM,
      USDC and EURC since {from}. Last round {ago(n.newest_round.replace(" ", "T").replace(" UTC", "Z"), now)} ago
      {copy && " (the copy in the repo)"}.{" "}
      {n.false_refusals === 0
        ? "0 false alarms"
        : `${int(n.false_refusals)} refused rounds, every one counted as a false alarm`}
      . <a href="#/watch">Shadow watch</a>
    </p>
  );
}

const REPO = "https://github.com/Dakshhhhh-ops/firebreak";

/** The second forward test. `firstEnded`: the end of the first one, from its record. */
export function SecondLineView({ s, now, firstEnded }: { s: Second; now: number; firstEnded: string | null }) {
  return (
    <p className="heartbeat watch-line" aria-live="off">
      <span className="dot" aria-hidden="true" />
      Running now, on real mainnet data, read-only: the second forward test, since {ist(s.start_utc)}. Lock v3's frozen
      rule has checked {int(s.rounds.live + s.rounds.late)} of {int(s.rounds.possible)} rounds of both Reflector feeds,{" "}
      {int(s.prices.live.judged)} prices judged live
      {s.newest_round_utc && `, last round ${ago(s.newest_round_utc, now)} ago`}. {count(s.alarms.length, "alarm")},
      every one counted as false.
      {firstEnded && (
        <>
          {" "}
          The first test ended on {istDate(firstEnded)} (
          <a href={`${REPO}/blob/main/eval/forward/RESULT.md`}>its result</a>
          ); the hours between the two were not recorded.
        </>
      )}{" "}
      <a href="#/watch">Shadow watch</a>
    </p>
  );
}

export function WatchLine() {
  const newest = useNewest(),
    second = useSecond(),
    [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const w = watch(),
    n = newest ?? committed(w);
  if (second && second.rounds.possible > 0)
    return <SecondLineView s={second} now={now} firstEnded={w.both_feeds?.until ?? null} />;
  if (!n || !w.every_round) return null;
  return <WatchLineView n={n} from={w.every_round.from} now={now} copy={newest === null} />;
}
