// Four recorded loans, and where each of them stops on its way through the lock.
import { useState } from "react";
import doorJson from "../generated/door.json";
import worstJson from "../generated/worst.json";
import { asDoor, type Step, worstStory } from "../lib/door";
import { usd } from "../lib/format";
import { Tx } from "../ui";

const door = asDoor(doorJson), worst = worstStory(worstJson);
const raw = worstJson as unknown as { collateral: string; prices: { normal: number; bad: number }; story: { steps: (Step & { pool: string; step: string })[] } } | null;
const honest = raw?.story.steps.find((s) => s.pool === "new" && s.step.startsWith("An honest loan"));

interface Loan {
  /** Which version of the lock was asked. */
  lock: "first" | "new";
  name: string; prices: [string, string]; low?: string; asked: number; worth: number; step: Step; note: string;
  /** The check that says no. Absent if the pool pays. */
  stop?: 0 | 1 | 2;
  lie?: boolean;
  /** The same loan at the pool that the note names. */
  other?: Step;
}

const price = (n: number) => `$${n.toFixed(2)}`, money = (n: number) => (n < 100 ? price(n) : usd(n));
export function loans(): Loan[] {
  const run = door?.run;
  if (!raw || !worst || !honest || !run) return [];
  const truth = price(raw.prices.normal), lie = price(raw.prices.bad), worth = (Number(raw.collateral) / 1e7) * raw.prices.normal;
  const { sudden, held } = worst, asked = sudden.present.usd, february = run.loans[1];
  return [
    { lock: "new", name: "True price", prices: [truth, truth], low: truth, asked: honest.usd, worth, step: honest, note: "An honest loan goes through, in one transaction." },
    { lock: "first", name: "One source lies", prices: [price(door.prices.bad), price(door.prices.normal)], asked: february.open.usd, worth: (Number(door.collateral) / 1e7) * door.prices.normal, stop: 0, lie: true, step: february.door, other: february.open, note: "The new version has the same first check. An equal pool without a lock paid" },
    { lock: "new", name: "Both lie, suddenly", prices: [lie, lie], low: truth, asked, worth, stop: 2, lie: true, step: sudden.new, other: sudden.present, note: "An equal pool with the first version of the lock, which has no check 3, paid" },
    { lock: "new", name: "Both lie for 95 minutes", prices: [lie, lie], low: lie, asked, worth, lie: true, step: held, note: "The lock pays the thief: no true price is left to compare with. For this record we wrote the 20 false prices faster." },
  ];
}

export function LoanPath({ start = 2 }: { start?: number }) {
  const [at, setAt] = useState(start), all = loans(), l = all[at];
  if (!l) return null;
  const checks = [
    ["Do two price sources agree?", `${l.prices[0]} and ${l.prices[1]}`],
    ["Is this hour's limit still open?", "Yes"],
    ["Is it covered at the lowest of the last 20 prices?", `Lowest: ${l.low}`],
  ];
  const paid = l.stop === undefined, bad = paid && l.lie;
  return (
    <section className="path" aria-labelledby="path">
      <h2 id="path">Four recorded loans. Pick one, see where it stops.</h2>
      <div className="sends" role="radiogroup" aria-labelledby="path">
        {all.map((o, i) => <label key={o.name}><input type="radio" name="loan" checked={i === at} onChange={() => setAt(i)} /><span>{o.name}</span></label>)}
      </div>
      <div className={`track${bad ? " bad" : ""}`}>
        <p className="kicker">{l.lock === "first" ? "Recorded with the first version of the lock" : "Recorded with the new version of the lock"}</p>
        <p className="ask"><span>Somebody asks for</span> <strong>{money(l.asked)}</strong> <span>on tokens worth {money(l.worth)}</span></p>
        <ol>
          {checks.map(([question, answer], i) => {
            const state = paid || i < l.stop! ? "yes" : i === l.stop ? "no" : "later";
            return <li key={question} className={state}><i aria-hidden="true" /><span>{question}</span><b>{state === "later" ? "Not asked" : <>{answer}{state === "no" && <em> No</em>}</>}</b></li>;
          })}
        </ol>
        <div className="end" role="status">
          <p>{bad ? "Three times yes. The pool pays the thief" : paid ? "Three times yes. The pool pays" : `Question ${l.stop! + 1} says no. The pool pays`}</p>
          <strong>{paid ? money(l.step.usd) : "$0"}</strong>
          <p>Transaction <Tx hash={l.step.tx.hash} /></p>
        </div>
      </div>
      <p className="fine">{l.note}{l.other && <> {money(l.other.usd)}: <Tx hash={l.other.tx.hash} /></>}</p>
    </section>
  );
}
