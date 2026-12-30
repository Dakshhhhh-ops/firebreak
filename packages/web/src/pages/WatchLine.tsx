// The start page's one line of the shadow watch (#/watch): the recorder's newest count, or the repo's copy, and how long ago its last round was.
import { useEffect, useState } from "react";
import { duration, int } from "../lib/format";
import { committed, type Newest, useNewest, watch } from "../lib/watch";

/** `n`: the count shown. `copy`: it is the repo's copy, because the recorder's newest could not be read. */
export function WatchLineView({ n, from, now, copy }: { n: Newest; from: string; now: number; copy: boolean }) {
  const ago = Math.max(0, (now - Date.parse(n.newest_round.replace(" ", "T").replace(" UTC", "Z"))) / 1000);
  return (
    <p className="heartbeat watch-line" aria-live="off">
      <span className="dot" aria-hidden="true" />
      Running now, on real mainnet data, read-only: lock v3's frozen rule has checked {int(n.rounds)} rounds of XLM,
      USDC and EURC since {from}. Last round {duration(ago)} ago{copy && " (the copy in the repo)"}.{" "}
      {n.false_refusals === 0
        ? "0 false alarms"
        : `${int(n.false_refusals)} refused rounds, every one counted as a false alarm`}
      . <a href="#/watch">Shadow watch</a>
    </p>
  );
}

export function WatchLine() {
  const newest = useNewest(),
    [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const w = watch(),
    n = newest ?? committed(w);
  if (!n || !w.every_round) return null;
  return <WatchLineView n={n} from={w.every_round.from} now={now} copy={newest === null} />;
}
