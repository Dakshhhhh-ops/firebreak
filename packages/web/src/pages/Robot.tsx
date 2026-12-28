// One line: when a robot of ours last attacked the two pools with this page, and what came of it.
import { useEffect, useState } from "react";
import { duration } from "../lib/format";
import { REPO } from "../lib/numbers";
import { type Checked, news } from "../lib/robot";

const URL = "https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/newcomer/summary.json";

export function Robot() {
  const [c, setC] = useState<Checked | null>(null);
  // Without an answer there is no line: then we know nothing.
  useEffect(() => { fetch(URL, { signal: AbortSignal.timeout(8000) }).then((r) => (r.ok ? r.json() : null)).then(setC, () => {}); }, []);
  return c && <LastCheck c={c} now={Date.now()} />;
}

export function LastCheck({ c, now }: { c: Checked; now: number }) {
  const n = news(c, now);
  if (!n) return null;
  const tx = (hash: string | null, words: string) => (hash ? <a href={`https://stellar.expert/explorer/testnet/tx/${hash}`} target="_blank" rel="noreferrer">{words}</a> : words);
  const p = n.passed, ago = duration(n.ago), before = p && duration((now - Date.parse(p.at)) / 1000);
  const result = p && <>{tx(p.open, "the pool without a lock paid")}, {tx(p.locked, "ours refused")}</>;
  return (
    <p className="muted robot">
      {n.state === "passed" ? <>Last checked by our robot {ago} ago: {result}.</> : <>
        {n.state === "old" ? `Our robot has not checked this page for ${ago}.` : n.state === "three failed" ? `The last three checks by our robot failed, the newest ${ago} ago.` : `Last checked by our robot ${ago} ago: that check failed.`}
        {" "}{result ? <>The last one that passed was {before} ago: {result}.</> : "None has passed so far."}
      </>} <a href={`${REPO}/tree/newcomer`}>All checks</a>
    </p>
  );
}
