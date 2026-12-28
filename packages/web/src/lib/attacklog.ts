// The two public attack logs: the old lock's, and the one of the lock with the worst-price rule.
import { useEffect, useState } from "react";
import copyJson from "../generated/attacklog.json";
import newCopyJson from "../generated/newlog.json";
import { asLog, type AttackLog, type Count, isCount, sum } from "./door";

/** Each branch has a summary.json, written after every few rounds. The copy in the repo stands in when it can't be read. */
const summary = (branch: string) => `https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/${branch}/summary.json`;
const copy = asLog(copyJson);

/** `offline`: the newest count couldn't be read, and `s` is the copy. Before `read`, `s` is the copy as well. */
function useLog<T>(branch: string, parse: (x: unknown) => T | null, copy: T | null) {
  const [log, setLog] = useState({ s: copy, offline: false, read: false });
  useEffect(() => {
    fetch(summary(branch), { signal: AbortSignal.timeout(8000) })
      .then((r) => r.json())
      .then(parse, () => null)
      .then((s) => setLog({ s: s ?? copy, offline: !s, read: true }));
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- every caller passes the same three values for good
  }, []);
  return log;
}
export const useAttackLog = () => useLog("attack-log", asLog, copy);
export const without = (...logs: AttackLog[]) => sum(logs.flatMap((l) => l.ways.map((w) => w.open)));
export const withDoor = (...logs: AttackLog[]) =>
  sum(logs.flatMap((l) => l.ways.flatMap((w) => [w.straight, w.through_door])));

/** The big number: what the pool with the lock paid, and what the pool beside it paid for the same attacks. That one has no lock, or in the new lock's log (`fresh`) the old one. */
export interface Tally {
  made_at: string;
  lock: Omit<Count, "last_tx">;
  other: Omit<Count, "last_tx">;
  fresh: boolean;
  /** Rounds that broke off before the first attack. */ stopped?: number;
}
export const tally = (s: AttackLog): Tally => ({
  made_at: s.made_at,
  lock: withDoor(s),
  other: without(s),
  fresh: false,
});
export function newTally(x: unknown): Tally | null {
  const s = x as { made_at?: string; stopped?: number; attacks?: { present?: Count; new?: Count } } | null,
    { present, new: ours } = s?.attacks ?? {};
  return s?.made_at &&
    !Number.isNaN(Date.parse(s.made_at)) &&
    present &&
    ours &&
    isCount(present) &&
    isCount(ours) &&
    ours.attempts > 0
    ? { made_at: s.made_at, lock: ours, other: present, fresh: true, stopped: s.stopped }
    : null;
}
const NEW = "worst-price-log";
/** `proof`: the log that the shared numbers name. It changes there, once the new lock's log is long enough. */
export const useTally = (proof: string) => {
  const fresh = proof.endsWith(`/tree/${NEW}`);
  return useLog(
    fresh ? NEW : "attack-log",
    fresh
      ? newTally
      : (x) => {
          const s = asLog(x);
          return s && tally(s);
        },
    fresh ? newTally(newCopyJson) : copy && tally(copy),
  );
};
