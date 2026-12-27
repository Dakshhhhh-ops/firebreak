import { useEffect, useRef, useState } from "react";
import { date, usd } from "../lib/format";
import { oneOnOne } from "../lib/race";
import type { Pool, TwinStep, Twins } from "../lib/twins";
import { Tx } from "../ui";

/** How much faster than it happened the recording plays. */
export const FASTER = 5;
const POOLS: [Pool, string][] = [["control", "Without Firebreak"], ["protected", "With Firebreak"]];

type Step = TwinStep & { at: number };
/** The recorded attack from the false price on. `at` is in seconds after that price. */
export function timed(t: Twins): Step[] {
  const steps = t.steps.filter((s) => s.part === "attack");
  const zero = Date.parse(steps.find((s) => s.pool === "both")!.tx.closed_at);
  return steps.map((s) => ({ ...s, at: (Date.parse(s.tx.closed_at) - zero) / 1000 })).filter((s) => s.at >= 0);
}
const lent = (t: Twins, steps: Step[], pool: Pool) => steps.reduce((n, s) => (s.pool === pool && s.loan !== undefined && s.tx.ok ? n + t.loans[s.loan].usd : n), 0);

/** One recorded attack on two test pools, played on a button press. The same table as in the README, filled in step by step. */
export function Attack({ t }: { t: Twins }) {
  const steps = timed(t), end = Math.max(...steps.map((s) => s.at));
  const [at, setAt] = useState(-1);
  const stage = useRef<HTMLDivElement>(null);
  const playing = at >= 0 && at < end;
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setAt((n) => n + 1), 1000 / FASTER);
    return () => clearInterval(id);
  }, [playing]);

  function play() {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    setAt(still ? end : 0);
    stage.current?.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
  }

  return (
    <section className="play" aria-label="The same attack on two pools">
      <div className="actions">
        <button className="primary" onClick={play}>{at < 0 ? "Play February's attack on both pools" : "Play it again"}</button>
        <p><strong>Recorded</strong> on {date(Date.parse(steps[0].tx.closed_at) / 1000)}, played {FASTER} times faster. Or <a href="#/live">attack a live test pool yourself</a>, no wallet needed.</p>
      </div>
      <div ref={stage}>
        <Scene t={t} at={at} />
      </div>
      <p className="muted">These are real transactions on Stellar's test network, where tokens are worth nothing, at 1/1000 of February's amounts. We set the price and sent the stop before the first loan. So this shows what the stop does, not who is faster. {oneOnOne && <>With one attack against one stop, <a href="#/evidence/prepared">{oneOnOne}</a>.</>}</p>
    </section>
  );
}

/** Both pools `at` seconds after the false price. Below zero nothing has happened yet. */
export function Scene({ t, at }: { t: Twins; at: number }) {
  const all = timed(t), seen = all.filter((s) => s.at <= at);
  const price = all.find((s) => s.pool === "both")!;
  const [, bad, normal] = price.step.match(/([\d.]+) after ([\d.]+)$/) ?? [, "false", "normal"];
  const stopped = (steps: Step[], pool: Pool) => steps.find((s) => s.pool === pool && Number(s.pool_status[0]) > 1);
  const asked = (steps: Step[], pool: Pool, loan: number) => steps.find((s) => s.pool === pool && s.loan === loan);

  // The sentence changes only at these moments, so that a screen reader can keep up.
  const stop = stopped(all, "protected"), first = POOLS.map(([p]) => asked(all, p, 0)), end = Math.max(...all.map((s) => s.at));
  const said: [number | undefined, string][] = [
    [-Infinity, "Two equal pools read the same price. Only one of them has Firebreak."],
    [0, `A false price arrives. It says the token is worth ${bad} instead of ${normal}.`],
    [stop?.at, `${stop?.at} seconds later someone sends the stop. The contract checks the price itself and turns new loans off.`],
    [first[0]?.at, `The attacker asks for a loan. Without Firebreak, the pool ${first[0]?.tx.ok ? "pays" : "refuses"}.`],
    [first[1]?.at, `The attacker asks for the same loan. With Firebreak, the pool ${first[1]?.tx.ok ? "pays" : "refuses"}.`],
    [end, `After ${end} seconds it is over. The attacker got ${usd(lent(t, all, "control"))} from one pool and ${usd(lent(t, all, "protected"))} from the other.`],
  ];

  return (
    <>
      <p className="said" role="status">{said.filter(([from]) => from !== undefined && from <= at).at(-1)![1]}</p>
      <table className="duel">
        <thead><tr><td />{POOLS.map(([p, name]) => <th key={p} scope="col">{name}</th>)}</tr></thead>
        <tbody>
          <tr><th scope="row">Price both read</th><td colSpan={2}>{at >= 0 ? <><strong className="bad">{bad}</strong> <Tx hash={price.tx.hash} /></> : normal}</td></tr>
          <tr><th scope="row">New loans</th>{POOLS.map(([p]) => {
            const s = stopped(seen, p);
            return <td key={p}>{s ? <><strong className="good">Off</strong> <Tx hash={s.tx.hash} /></> : "On"}</td>;
          })}</tr>
          {t.loans.map((l, i) => (
            <tr key={i}><th scope="row">Loan of {usd(l.usd)}</th>{POOLS.map(([p]) => {
              const s = asked(seen, p, i);
              return <td key={p}>{s ? <><strong className={`tag fill-${s.tx.ok ? "lost" : "held"}`}>{s.tx.ok ? "Paid" : "Refused"}</strong> <Tx hash={s.tx.hash} /></> : <span className="muted">not asked yet</span>}</td>;
            })}</tr>
          ))}
          <tr className="got"><th scope="row">Attacker got</th>{POOLS.map(([p]) => <td key={p} className={lent(t, seen, p) > 0 ? "bad" : stopped(seen, p) ? "good" : undefined}>{usd(lent(t, seen, p))}</td>)}</tr>
        </tbody>
      </table>
    </>
  );
}
