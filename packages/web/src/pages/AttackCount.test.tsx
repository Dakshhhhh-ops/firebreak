import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { AttackLog, Count } from "../lib/door";
import { CountLine } from "./AttackCount";

// Made up, in the shape of summary.json on the branch attack-log.
const n = (attempts: number, paid = 0): Count => ({ attempts, paid, refused: attempts - paid, other: 0, usd: paid * 1000.2, last_tx: null });
const log: AttackLog = {
  made_at: "2026-12-28T06:00:00Z", started_at: "2026-12-27T17:00:00Z", last_round_at: "2026-12-28T05:55:00Z", door: "D", open_pool: "O", door_pool: "P",
  rounds: 80, disturbed: 0, unfinished: 0, not_landed: 0, honest: { asked: 80, paid: 80, refused: 0, last_tx: null }, earlier: [],
  ways: [{ way: "one_loan", label: "one loan", open: n(80, 80), straight: n(80), through_door: n(80) }, { way: "by_allowance", label: "by allowance", open: n(80, 79), straight: n(80), through_door: null }],
};
const line = (s: AttackLog, offline = false, at = "2026-12-28T06:10:00Z") => renderToStaticMarkup(<CountLine s={s} offline={offline} now={Date.parse(at)} />).replace(/<!-- -->|<\/?b>/g, "");

test("the start page adds up the attacks of the public log", () => {
  expect(line(log)).toContain("240 attacks on the pool with the price door since 27 Dec 2026: 0 paid. The same attacks without it: 159 of 160 paid. <a");
  expect(line(log)).not.toContain("Counted on");
});

test("an attack that paid is in the line, also one on an earlier version of the door", () => {
  const paid = { ...log, ways: [{ ...log.ways[0], through_door: n(80, 2) }] };
  expect(line(paid)).toContain("160 attacks on the pool with the price door since 27 Dec 2026: 2 paid, $2,000 in total.");
  expect(line({ ...log, earlier: [{ ...paid, started_at: "2026-12-26T17:00:00Z" }] })).toContain("400 attacks on the pool with the price door since 26 Dec 2026, all its versions together: 2 paid, $2,000 in total.");
});

test("the saved copy and an old count say when they were made", () => {
  expect(line(log, true)).toContain("Counted on 28 Dec 2026, 06:00 UTC. The newest count can&#x27;t be read right now.");
  expect(line(log, false, "2026-12-28T09:00:00Z")).toContain("Counted on 28 Dec 2026, 06:00 UTC. <a");
});
