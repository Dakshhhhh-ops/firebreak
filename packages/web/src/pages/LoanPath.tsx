// Four recorded loans, and what happened inside each of them.
import { useState } from "react";
import doorJson from "../generated/door.json";
import insideJson from "../generated/inside.json";
import worstJson from "../generated/worst.json";
import { asDoor, NINE, type Step, worstStory } from "../lib/door";
import { usd } from "../lib/format";
import type { Inside } from "../lib/inside";
import { Tx } from "../ui";
import { Steps } from "./Inside";

const door = asDoor(doorJson),
  worst = worstStory(worstJson),
  recorded = insideJson as unknown as Record<string, Inside>;
const raw = worstJson as unknown as {
  collateral: string;
  prices: { normal: number; bad: number };
  story: { steps: (Step & { pool: string; step: string })[] };
} | null;
const honest = raw?.story.steps.find((s) => s.pool === "new" && s.step.startsWith("An honest loan"));

interface Loan {
  /** Which version of the lock was asked. */
  lock: "first" | "new";
  name: string;
  asked: number;
  worth: number;
  step: Step;
  inside: Inside;
  note: string;
  lie?: boolean;
  /** The same loan at the pool that the note names. */
  other?: Step;
}

const money = (n: number) => (n < 100 ? `$${n.toFixed(2)}` : usd(n));
export function loans(): Loan[] {
  const run = door?.run;
  if (!raw || !worst || !honest || !run) return [];
  const worth = (Number(raw.collateral) / 1e7) * raw.prices.normal,
    { sudden, held } = worst,
    asked = sudden.present.usd,
    february = run.loans[1];
  const all: Omit<Loan, "inside">[] = [
    {
      lock: "new",
      name: "True price",
      asked: honest.usd,
      worth,
      step: honest,
      note: "An honest loan goes through, in one transaction.",
    },
    {
      lock: "first",
      name: "One source lies",
      asked: february.open.usd,
      worth: (Number(door.collateral) / 1e7) * door.prices.normal,
      lie: true,
      step: february.door,
      other: february.open,
      note: "The current lock asks the same first question. An equal pool without a lock paid",
    },
    {
      lock: "new",
      name: "Both lie, suddenly",
      asked,
      worth,
      lie: true,
      step: sudden.new,
      other: sudden.present,
      note: "An equal pool with the earlier lock, which doesn't ask the last question, paid",
    },
    {
      lock: "new",
      name: "Both lie for 95 minutes",
      asked,
      worth,
      lie: true,
      step: held,
      note: "No true price is left to compare with. For this record we wrote the 20 false prices faster.",
    },
  ];
  return all.flatMap((l) => (recorded[l.step.tx.hash] ? { ...l, inside: recorded[l.step.tx.hash] } : []));
}

export function LoanPath({ start = 2 }: { start?: number }) {
  const [at, setAt] = useState(start),
    all = loans(),
    l = all[at];
  if (!l) return null;
  return (
    <section className="path" aria-labelledby="path">
      <h2 id="path">Four recorded loans. Pick one, see what happened inside.</h2>
      <div className="sends" role="radiogroup" aria-labelledby="path">
        {all.map((o, i) => (
          <label key={o.name}>
            <input type="radio" name="loan" checked={i === at} onChange={() => setAt(i)} />
            <span>{o.name}</span>
          </label>
        ))}
      </div>
      <p className="kicker">
        {l.lock === "first" ? "Recorded with the earlier lock" : "Recorded with the current lock"}
      </p>
      <p className="ask">
        <span>A loan of</span> <strong>{money(l.asked)}</strong> <span>on tokens worth {money(l.worth)}</span>
      </p>
      <Steps s={l.inside} lie={l.lie} amount={l.step.usd ? money(l.step.usd) : "$0"}>
        <p>
          Transaction <Tx hash={l.step.tx.hash} />
        </p>
      </Steps>
      <p className="fine">
        {l.note}
        {l.other && (
          <>
            {" "}
            {money(l.other.usd)}: <Tx hash={l.other.tx.hash} />
          </>
        )}
        {l.inside.end !== "shut" &&
          " Before the last question the lock also counts what has left the pool this hour. That was below the limit."}{" "}
        {NINE}
      </p>
    </section>
  );
}
