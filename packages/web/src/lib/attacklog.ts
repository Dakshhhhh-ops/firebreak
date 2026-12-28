// The public attack log, read by the door page and the start page.
import { useEffect, useState } from "react";
import copyJson from "../generated/attacklog.json";
import { asLog, type AttackLog, sum } from "./door";

/** Written by scripts/attack-log.ts after every few rounds. The copy in the repo stands in when it can't be read. */
const SUMMARY = "https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/attack-log/summary.json";
const copy = asLog(copyJson);

/** `offline`: the newest count couldn't be read, and `s` is the copy. Before `read`, `s` is the copy as well. */
export function useAttackLog() {
  const [log, setLog] = useState({ s: copy, offline: false, read: false });
  useEffect(() => {
    fetch(SUMMARY, { signal: AbortSignal.timeout(8000) }).then((r) => r.json()).then(asLog, () => null).then((s) => setLog({ s: s ?? copy, offline: !s, read: true }));
  }, []);
  return log;
}
export const without = (...logs: AttackLog[]) => sum(logs.flatMap((l) => l.ways.map((w) => w.open)));
export const withDoor = (...logs: AttackLog[]) => sum(logs.flatMap((l) => l.ways.flatMap((w) => [w.straight, w.through_door])));
