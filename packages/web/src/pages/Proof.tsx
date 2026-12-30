import { useEffect, useRef, useState } from "react";
import censusJson from "../generated/census.json";
import deploymentJson from "../generated/deployment.json";
import doorJson from "../generated/door.json";
import resultsJson from "../generated/lockresults.json";
import replayJson from "../generated/replay.json";
import story from "../generated/story.json";
import worstJson from "../generated/worst.json";
import v3Json from "../generated/v3.json";
import liquidationJson from "../generated/liquidation.json";
import type { Census, Deployment, Replay } from "../lib/data";
import { finish } from "../lib/done";
import { int } from "../lib/format";
import {
  Borrowed,
  type Claim,
  claims,
  type Ctx,
  type Finding,
  liveCtx,
  type LiquidationRecord,
  type LockRecord,
  type Saved,
  SIMULATED,
} from "../lib/proof";
import { REPO } from "../lib/numbers";
import { Big, Section } from "../ui";

export const all = claims({
  deployment: deploymentJson as unknown as Deployment | null,
  census: censusJson as unknown as Census | null,
  replay: replayJson as unknown as Replay | null,
  lock: doorJson as unknown as LockRecord | null,
  worst: worstJson as unknown as LockRecord | null,
  v3: v3Json as unknown as LockRecord | null,
  liquidation: liquidationJson as unknown as LiquidationRecord | null,
  results: resultsJson as unknown as Record<string, Saved> | null,
});
const PARTS = {
  lock: [
    "The lock, on Stellar's test network",
    "Our main part. The pools are our own and worth nothing, and we made up the prices. No real pool uses it. Test networks are wiped from time to time, and these claims then can't be checked any more.",
  ],
  mainnet: ["On Stellar's main network", "Real pools and real money. None of these pools uses Firebreak."],
  testnet: [
    "The emergency stop, on Stellar's test network",
    "Also our own pools, worth nothing, with prices we made up.",
  ],
} as const;
const parts = ["lock", "mainnet", "testnet"] as const;
/** Claims checked at the same time. */
const AT_ONCE = 5;
export type Result = Finding | { unknown: string } | "checking";
/** Never throws: what couldn't be looked at is unknown, not confirmed. */
export const look = (c: Claim, ctx: Ctx): Promise<Finding | { unknown: string }> =>
  c
    .check(ctx)
    .catch((e: Error) => (e instanceof Borrowed ? { pass: false, detail: e.message } : { unknown: e.message }));
export const WORD = {
  pass: "Confirmed",
  fail: "Failed",
  unknown: "Couldn't check",
  checking: "Checking…",
  none: "Not checked yet",
};
export const state = (r: Result | undefined): keyof typeof WORD =>
  !r ? "none" : r === "checking" ? "checking" : "unknown" in r ? "unknown" : r.pass ? "pass" : "fail";

/** What the network just answered. Beside the list on wide screens, under the pressed line on narrow ones. */
function Receipt({ id, r }: { id: string; r: Result | undefined }) {
  const c = all.find((c) => c.id === id)!,
    s = state(r);
  return (
    <div className={`receipt ${s}`}>
      <p className="kicker">{WORD[s]}</p>
      <p className="title">{c.title}</p>
      <p>{r && r !== "checking" && ("unknown" in r ? r.unknown : r.detail)}</p>
      <p className="links-row">
        {c.links.map((l) => (
          <a key={l.href} href={l.href} target="_blank" rel="noreferrer">
            {l.label}
          </a>
        ))}
      </p>
    </div>
  );
}

export function Proof() {
  const [results, setResults] = useState<Record<string, Result>>({});
  const [busy, setBusy] = useState(false),
    [last, setLast] = useState<string>();
  const run = async (list: typeof all) => {
    setBusy(true);
    const set = (id: string, r: Result) => setResults((o) => ({ ...o, [id]: r }));
    const ctx = liveCtx();
    let confirmed = 0;
    // A few at a time: the public servers limit how much one visitor may ask at once.
    const queue = [...list];
    const worker = async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        set(c.id, "checking");
        const r: Result = await look(c, ctx);
        if (state(r) === "pass") confirmed++;
        set(c.id, r);
        setLast(c.id);
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    if (list === all) finish("proof", `You checked ${all.length} of our claims. ${confirmed} confirmed.`);
    setBusy(false);
  };
  // The check starts on its own as the page opens; a ref, so that React's double start in development asks once.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void run(all);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, when the page opens
  }, []);
  const count = (s: keyof typeof WORD) => all.filter((c) => state(results[c.id]) === s).length;
  const done = all.length - count("none") - count("checking");
  return (
    <>
      <header className="tool-head proof-head">
        <div className="tool-copy">
          <p className="kicker">Proof · Network receipts</p>
          <h1>Don't take our word for it</h1>
          <p className="lede">
            As this page opens, your own browser asks Stellar's public servers about each claim. Press the button to ask
            again. Nothing goes through a server of ours.
          </p>
          <div>
            <button className="primary" disabled={busy} onClick={() => void run(all)}>
              {busy
                ? `Checking, ${done} of ${all.length} done`
                : done === all.length
                  ? "Check everything again"
                  : `Check all ${all.length} claims now`}
            </button>
          </div>
          <p role="status">
            {!busy && done > 0 && (
              <>
                <strong>
                  {count("pass")} confirmed, {count("fail")} failed, {count("unknown")} couldn't be checked.
                </strong>{" "}
                {count("unknown") > 0 &&
                  "\"Couldn't check\" means a server didn't answer or no longer has the data. It confirms nothing."}
              </>
            )}
          </p>
          <p className="fine">
            <b>"Confirmed" means the record says what we say,</b> also about our losses. It doesn't mean Firebreak is
            safe: nobody outside has audited it. Each claim about a lock says which one: today's, or the first.
          </p>
          {last && <Receipt id={last} r={results[last]} />}
          {story.calls && (
            <Big
              facts={[
                {
                  n: story.calls,
                  words: "test calls, none broke the lock's rules",
                  beside: "Our own tests, on the earlier lock",
                  href: `${REPO}/blob/main/docs/VERIFICATION.md#what-we-tested`,
                },
              ]}
            />
          )}
        </div>
        <section className="board" aria-labelledby="board">
          <h2 id="board">{all.length} claims. Press one, or check them all.</h2>
          {parts.map((part) => (
            <div key={part}>
              <h3>{PARTS[part][0]}</h3>
              <ul>
                {all
                  .filter((c) => c.part === part)
                  .map((c) => {
                    const s = state(results[c.id]);
                    return (
                      <li key={c.id}>
                        <button className={s} disabled={busy} onClick={() => void run([c])}>
                          <i aria-hidden="true" />
                          <span>{c.short}</span>
                          <small>{WORD[s]}</small>
                        </button>
                        {c.id === last && <Receipt id={last} r={results[last]} />}
                      </li>
                    );
                  })}
              </ul>
            </div>
          ))}
        </section>
      </header>
      {parts.map((part) => (
        <Section key={part} id={part} title={PARTS[part][0]} note={<p>{PARTS[part][1]}</p>}>
          <ol className="claims">
            {all
              .filter((c) => c.part === part)
              .map((c) => {
                const r = results[c.id],
                  s = state(r);
                return (
                  <li key={c.id}>
                    <h3>{c.title}</h3>
                    <p className="muted">{c.how}</p>
                    <p>
                      <span className={`badge ${s}`}>{WORD[s]}</span>{" "}
                      {r && r !== "checking" && ("unknown" in r ? r.unknown : r.detail)}{" "}
                      {s === "unknown" && !busy && (
                        <button className="link" onClick={() => void run([c])}>
                          Try again
                        </button>
                      )}
                    </p>
                    <p className="links-row">
                      {c.links.map((l) => (
                        <a key={l.href} href={l.href} target="_blank" rel="noreferrer">
                          {l.label}
                        </a>
                      ))}
                    </p>
                  </li>
                );
              })}
          </ol>
          {part === "lock" && (
            <p>
              We sent {int(SIMULATED.requests)} simulated loan requests to our two locks in front of Blend's own pool
              code, and every answer was the one our arithmetic had predicted. That shows that contract and arithmetic
              agree. It is not that many different attacks, and the current lock ran from its source, not from the built
              file. <a href={SIMULATED.run}>The run</a>.
            </p>
          )}
        </Section>
      ))}
      <Section id="more" title="What this page can't show">
        <p>
          "Confirmed" means the public record says what we say. It doesn't mean Firebreak is safe: nobody has audited
          it. The results on past prices are in files anyone can recompute, with the commands in the repository, not in
          a browser. <a href="#/evidence">See the evidence</a> and <a href="#/limits">the limits</a>.
        </p>
      </Section>
    </>
  );
}
