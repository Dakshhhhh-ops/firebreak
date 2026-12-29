// One line: when a robot of ours last attacked the two pools with this page, and what came of it.
import { useEffect, useState } from "react";
import { duration } from "../lib/format";
import { REPO } from "../lib/numbers";
import { type Cause, type Checked, news } from "../lib/robot";

const URL = "https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/newcomer/summary.json";

export function Robot() {
  const [c, setC] = useState<Checked | null>(null);
  // Without an answer there is no line: then we know nothing.
  useEffect(() => {
    fetch(URL, { signal: AbortSignal.timeout(8000) })
      .then((r) => (r.ok ? r.json() : null))
      .then(setC, () => {});
  }, []);
  return c && <LastCheck c={c} now={Date.now()} />;
}

/** After "Our robot tried N ago, ". */
const ENDED: Record<Cause, string> = {
  site: "and this check failed.",
  network: "but Stellar's test network was down. That says nothing about this page.",
  host: "but the site's host stopped it at the door, as it does with robots. That says nothing about this page.",
  robot: "but it broke down by itself. That says nothing about this page.",
  unclear: "but it got no result. We don't know yet if this page was at fault.",
};

export function LastCheck({ c, now }: { c: Checked; now: number }) {
  const n = news(c, now);
  if (!n) return null;
  const tx = (hash: string | null, words: string) =>
    hash ? (
      <a href={`https://stellar.expert/explorer/testnet/tx/${hash}`} target="_blank" rel="noreferrer">
        {words}
      </a>
    ) : (
      words
    );
  const since = (at: string) => duration((now - Date.parse(at)) / 1000),
    p = n.passed,
    ago = duration(n.ago);
  const result = p && (
    <>
      {tx(p.open, "the pool without a lock paid")}, {tx(p.locked, "ours refused")}
    </>
  );
  return (
    <p className="muted robot">
      {n.state === "passed" ? (
        <>
          Last checked by our robot {ago} ago: {result}.
        </>
      ) : (
        <>
          {n.state === "old"
            ? `Our robot has not checked this page for ${ago}.`
            : `${n.state === "three" ? "None of the last three checks by our robot passed. It last tried" : "Our robot tried"} ${ago} ago, ${ENDED[n.cause]}`}
          {n.state === "old" && !c.newest[0].ok && ` Back then it did not pass.`}
          {n.fault && ` A check ${since(n.fault.at)} ago failed because of this page, and none has passed since.`}{" "}
          {result ? (
            <>
              The last one that passed was {since(p.at)} ago: {result}.
            </>
          ) : (
            "None has passed so far."
          )}
        </>
      )}{" "}
      <a href={`${REPO}/tree/newcomer`}>All checks</a>
    </p>
  );
}
