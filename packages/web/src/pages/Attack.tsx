import { useEffect, useRef, useState } from "react";
import { type Door, type Recorded, type Step, verdict } from "../lib/door";
import { date, usd } from "../lib/format";
import { Tx } from "../ui";

/** How much faster than it happened the recording plays. */
export const FASTER = 5;
const POOLS = [
  ["open", "Without Firebreak"],
  ["door", "With Firebreak"],
] as const;
type Pool = (typeof POOLS)[number][0];

type Shown = Step & { pool: Pool | "both"; loan?: number; at: number };
/** An honest loan, the false price, and February's loans on both pools, in the order of the ledger. `at` is in seconds after the false price. */
export function timed({ honest, jump, loans }: Recorded): Shown[] {
  const zero = Date.parse(jump.tx.closed_at),
    at = (s: Step) => (Date.parse(s.tx.closed_at) - zero) / 1000;
  return [
    { ...honest, pool: "door" as const, at: at(honest) },
    { ...jump, pool: "both" as const, at: 0 },
    ...loans.flatMap((l, loan) => POOLS.map(([pool]) => ({ ...l[pool], pool, loan, at: at(l[pool]) }))),
  ].sort((a, b) => a.at - b.at);
}
const lent = (steps: Shown[], pool: Pool) =>
  steps.reduce((n, s) => (s.pool === pool && s.loan !== undefined ? n + s.usd : n), 0);

/** One recorded attack on two test pools, played on a button press. The same table as in the README, filled in step by step. */
export function Attack({ d, run, auto }: { d: Door; run: Recorded; auto?: boolean }) {
  const steps = timed(run),
    start = steps[0].at,
    end = steps.at(-1)!.at;
  const [at, setAt] = useState(-Infinity);
  const stage = useRef<HTMLDivElement>(null);
  const playing = at >= start && at < end;
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setAt((n) => n + 1), 1000 / FASTER);
    return () => clearInterval(id);
  }, [playing]);

  function play() {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    setAt(still ? end : start);
    stage.current?.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
  }
  // #/replay/play plays it at once.
  useEffect(() => {
    if (auto) play();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- play is made anew at every render, and only the address may start it
  }, [auto]);

  return (
    <section className="play" aria-label="The same attack on two pools">
      <div className="actions">
        <button className="primary" onClick={play}>
          {at < start ? "Play February's attack on both pools" : "Play it again"}
        </button>
        <p>
          <strong>Recorded</strong> on {date(Date.parse(run.jump.tx.closed_at) / 1000)}, played {FASTER} times faster.
          Or <a href="#/rob">try to steal from it yourself</a>.
        </p>
      </div>
      <div ref={stage}>
        <Scene d={d} run={run} at={at} />
      </div>
      <p className="muted">
        These are real transactions on Stellar's test network, where tokens are worth nothing, at 1/1000 of February's
        amounts. We set the price. No bot was running and nobody pressed a stop. The pool checked the price inside each
        loan.
      </p>
    </section>
  );
}

/** Both pools `at` seconds after the false price. */
export function Scene({ d, run, at }: { d: Door; run: Recorded; at: number }) {
  const all = timed(run),
    seen = all.filter((s) => s.at <= at);
  const { normal, bad } = d.prices,
    jumped = at >= 0;
  const asked = (steps: Shown[], pool: Pool, loan?: number) => steps.find((s) => s.pool === pool && s.loan === loan);
  const loans = (pool: Pool) => all.filter((s) => s.pool === pool && s.loan !== undefined),
    [open, door] = POOLS.map(([p]) => loans(p));
  const pays = (s: Shown) => (s.usd > 0 ? "pays" : "refuses"),
    end = all.at(-1)!.at;

  // The sentence changes only at these moments, so that a screen reader can keep up.
  const said: [number | undefined, string][] = [
    [-Infinity, "Two equal pools read the same price. Only one of them has Firebreak."],
    [all[0].at, "At the normal price, the pool with Firebreak pays an honest loan."],
    [0, `A false price arrives. It says the token is worth $${bad} instead of $${normal}.`],
    [open[0].at, `The attacker asks for a loan. Without Firebreak, the pool ${pays(open[0])}.`],
    [
      open.at(-1)!.at < door[0].at ? open.at(-1)!.at : undefined,
      "Now the attacker asks the pool with Firebreak for the same loans.",
    ],
    [door[0].at, `With Firebreak, the pool checks the price inside the loan. It ${pays(door[0])}.`],
    [
      end,
      `After ${end} seconds it is over. The attacker got ${usd(lent(all, "open"))} from one pool and ${usd(lent(all, "door"))} from the other.`,
    ],
  ];
  const cell = (s: Shown | undefined, good: boolean) =>
    s ? (
      <>
        <strong className={`tag ${good ? "fill-held" : "fill-lost"}`}>{s.usd > 0 ? "Paid" : "Refused"}</strong>{" "}
        <Tx hash={s.tx.hash} />
      </>
    ) : (
      <span className="muted">not asked yet</span>
    );

  return (
    <>
      <p className="said" role="status">
        {said.filter(([from]) => from !== undefined && from <= at).at(-1)![1]}
      </p>
      <table className="duel">
        <thead>
          <tr>
            <td />
            {POOLS.map(([p, name]) => (
              <th key={p} scope="col">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Honest loan of {usd(run.honest.usd)}</th>
            <td className="muted">not asked</td>
            <td>{cell(asked(seen, "door"), true)}</td>
          </tr>
          <tr>
            <th scope="row">Price both read</th>
            <td colSpan={2}>
              {jumped ? (
                <>
                  <strong className="bad">${bad}</strong> <Tx hash={run.jump.tx.hash} />
                </>
              ) : (
                `$${normal}`
              )}
            </td>
          </tr>
          {d.loans.map((l, i) => (
            <tr key={i}>
              <th scope="row">Loan of {usd(l.usd)}</th>
              {POOLS.map(([p]) => {
                const s = asked(seen, p, i);
                return <td key={p}>{cell(s, !!s && verdict(s.answer, s.usd) === "refused")}</td>;
              })}
            </tr>
          ))}
          <tr className="got">
            <th scope="row">Attacker got</th>
            {POOLS.map(([p]) => (
              <td key={p} className={lent(seen, p) > 0 ? "bad" : asked(seen, p, 0) ? "good" : undefined}>
                {usd(lent(seen, p))}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </>
  );
}
