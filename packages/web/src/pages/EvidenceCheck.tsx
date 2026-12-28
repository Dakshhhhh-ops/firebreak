import { useState } from "react";
import type { Incident } from "../../../sdk/src/firebreak";
import { checkEvidence, type EvidenceResult } from "../lib/evidence";
import { count, dateTime } from "../lib/format";
import { testnetChain } from "../lib/proof";

const TITLE = { match: "Match", differs: "No match", gone: "The rounds are no longer available" };

/** For incidents that stored a hash of what the contract saw. Older contracts stored none, and then nothing is shown. */
export function Evidence({ engine, incidents }: { engine: string; incidents: Incident[] }) {
  const list = incidents.filter((i) => i.evidence_hash);
  const [found, setFound] = useState<Record<number, EvidenceResult | "busy" | { failed: string }>>({});
  if (!list.length) return null;
  const run = async (i: Incident) => {
    const set = (r: (typeof found)[number]) => setFound((f) => ({ ...f, [i.id]: r }));
    set("busy");
    set(await checkEvidence(testnetChain(), engine, i).catch((e: Error) => ({ failed: e.message })));
  };
  return (
    <>
      <h3>Check the evidence behind a freeze</h3>
      <p>
        When the contract opens an incident, it stores a fingerprint (a hash) of every price it looked at. Your browser
        can collect those prices from the feed, make the fingerprint again and compare.
      </p>
      <ul className="plain">
        {list.map((i) => {
          const r = found[i.id];
          return (
            <li key={i.id}>
              Incident {i.id}, {dateTime(Number(i.opened_ts))} UTC{" "}
              <button disabled={r === "busy"} onClick={() => void run(i)}>
                {r === "busy" ? "Checking…" : `Check incident ${i.id}`}
              </button>
              <div role="status">
                {r &&
                  r !== "busy" &&
                  ("failed" in r ? (
                    <p>We couldn't check it: {r.failed}</p>
                  ) : (
                    <p>
                      <strong>{TITLE[r.result]}.</strong> {evidenceText(r)}
                    </p>
                  ))}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="muted">
        A match shows which prices the contract used. It doesn't show that the feed told the truth.
      </p>
    </>
  );
}

const evidenceText = (r: EvidenceResult) => {
  if (r.result !== "match") return r.why ?? "";
  const at = (n: number) => dateTime(Number(r.rounds!.at(n)!.timestamp));
  return `The contract used exactly these ${count(r.rounds!.length, "price")}, from ${at(-1)} to ${at(0)} UTC.`;
};
