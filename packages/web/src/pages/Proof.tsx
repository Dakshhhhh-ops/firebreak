import { PageHead } from "../PageHead";
import { useState } from "react";
import censusJson from "../generated/census.json";
import deploymentJson from "../generated/deployment.json";
import doorJson from "../generated/door.json";
import resultsJson from "../generated/lockresults.json";
import replayJson from "../generated/replay.json";
import story from "../generated/story.json";
import worstJson from "../generated/worst.json";
import type { Census, Deployment, Replay } from "../lib/data";
import { finish } from "../lib/done";
import { Borrowed, type Claim, claims, type Ctx, type Finding, liveCtx, type LockRecord, type Saved, type WorstRecord } from "../lib/proof";
import { REPO } from "../lib/numbers";
import { Big, Section } from "../ui";

export const all = claims({ deployment: deploymentJson as unknown as Deployment | null, census: censusJson as unknown as Census | null, replay: replayJson as unknown as Replay | null, lock: doorJson as unknown as LockRecord | null, worst: worstJson as unknown as WorstRecord | null, results: resultsJson as unknown as Record<string, Saved> | null });
const PARTS = {
  lock: ["The lock, on Stellar's test network", "Our main part. The pools are our own and worth nothing, and we made up the prices. No real pool uses it. Test networks are wiped from time to time, and these claims then can't be checked any more."],
  mainnet: ["On Stellar's main network", "Real pools and real money. None of these pools uses Firebreak."],
  testnet: ["The emergency stop, on Stellar's test network", "Also our own pools, worth nothing, with prices we made up."],
} as const;
export type Result = Finding | { unknown: string } | "checking";
/** Never throws: what couldn't be looked at is unknown, not passed. */
export const look = (c: Claim, ctx: Ctx): Promise<Finding | { unknown: string }> => c.check(ctx).catch((e: Error) => (e instanceof Borrowed ? { pass: false, detail: e.message } : { unknown: e.message }));
export const WORD = { pass: "Passed", fail: "Failed", unknown: "Couldn't check", checking: "Checking…", none: "Not checked yet" };
export const state = (r: Result | undefined): keyof typeof WORD => (!r ? "none" : r === "checking" ? "checking" : "unknown" in r ? "unknown" : r.pass ? "pass" : "fail");

export function Proof() {
  const [results, setResults] = useState<Record<string, Result>>({});
  const [busy, setBusy] = useState(false);
  const run = async (list: typeof all) => {
    setBusy(true);
    const set = (id: string, r: Result) => setResults((o) => ({ ...o, [id]: r }));
    const ctx = liveCtx();
    let passed = 0;
    // One after another: the public servers limit how much one visitor may ask at once.
    for (const c of list) {
      set(c.id, "checking");
      const r: Result = await look(c, ctx);
      if (state(r) === "pass") passed++;
      set(c.id, r);
    }
    if (list === all) finish("proof", `You checked ${all.length} of our claims. ${passed} passed.`);
    setBusy(false);
  };
  const count = (s: keyof typeof WORD) => all.filter((c) => state(results[c.id]) === s).length;
  const done = all.length - count("none") - count("checking");
  return (
    <>
      <PageHead tool="proof" context="Network receipts">
        <h1>Don't take our word for it</h1>
        <Big facts={[
          { ...(done && !busy ? { n: `${count("pass")} of ${all.length}`, words: "claims passed, just now in your browser" } : { n: String(all.length), words: "claims your own browser can check" }), beside: "A pass means the record says what we say", href: `${REPO}/blob/main/CLAIMS.md` },
          ...(story.calls ? [{ n: story.calls, words: "test calls, none broke the lock's rules", beside: "Our own tests, on version 2 of the lock", href: `${REPO}/blob/main/docs/VERIFICATION.md#what-we-tested` }] : []),
        ]} />
        <p className="lede">Press the button and your own browser asks Stellar's public servers about each one, now. Nothing goes through a server of ours.</p>
        <div><button className="primary" disabled={busy} onClick={() => void run(all)}>{busy ? `Checking, ${done} of ${all.length} done` : done ? "Check everything again" : `Check all ${all.length} claims now`}</button></div>
        <p role="status">{!busy && done > 0 && <><strong>{count("pass")} passed, {count("fail")} failed, {count("unknown")} couldn't be checked.</strong> {count("unknown") > 0 && "\"Couldn't check\" means a server didn't answer or no longer has the data. It is not a pass."}</>}</p>
      </PageHead>
      {(["lock", "mainnet", "testnet"] as const).map((part) => (
        <Section key={part} id={part} title={PARTS[part][0]} note={<p>{PARTS[part][1]}</p>}>
          <ol className="claims">{all.filter((c) => c.part === part).map((c) => {
            const r = results[c.id], s = state(r);
            return (
              <li key={c.id}>
                <h3>{c.title}</h3>
                <p className="muted">{c.how}</p>
                <p><span className={`badge ${s}`}>{WORD[s]}</span> {r && r !== "checking" && ("unknown" in r ? r.unknown : r.detail)} {s === "unknown" && !busy && <button className="link" onClick={() => void run([c])}>Try again</button>}</p>
                <p className="links-row">{c.links.map((l) => <a key={l.href} href={l.href} target="_blank" rel="noreferrer">{l.label}</a>)}</p>
              </li>
            );
          })}</ol>
        </Section>
      ))}
      <Section id="more" title="What this page can't show">
        <p>A passed check means the public record says what we say. It doesn't mean Firebreak is safe: nobody has audited it. The results on past prices are in files anyone can recompute, with the commands in the repository, not in a browser. <a href="#/evidence">See the evidence</a> and <a href="#/limits">the limits</a>.</p>
      </Section>
    </>
  );
}
