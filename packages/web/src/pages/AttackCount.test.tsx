import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import worstJson from "../generated/worst.json";
import { type AttackLog, type Count, HELD, worstStory } from "../lib/door";
import { asRows, type Row } from "../lib/numbers";
import { LockRow, NumberRow } from "./AttackCount";

// Made up, in the shape of summary.json on the branch attack-log.
const n = (attempts: number, paid = 0): Count => ({ attempts, paid, refused: attempts - paid, other: 0, usd: paid * 1000.2, last_tx: null });
const log: AttackLog = {
  made_at: "2026-12-28T06:00:00Z", started_at: "2026-12-27T17:00:00Z", last_round_at: "2026-12-28T05:55:00Z", door: "D", open_pool: "O", door_pool: "P",
  rounds: 80, disturbed: 0, unfinished: 0, not_landed: 0, honest: { asked: 80, paid: 80, refused: 0, last_tx: null }, earlier: [],
  ways: [{ way: "one_loan", label: "one loan", open: n(80, 80), straight: n(80), through_door: n(80) }, { way: "by_allowance", label: "by allowance", open: n(80, 79), straight: n(80), through_door: null }],
};
const all: Row[] = [{ number: "$1.5 million", words: "made up", beside: "the other side", proof: "docs/X.md" }, { number: null, words: "attacks paid", beside: "old lock", proof: "https://example.org/log" }];
const plain = (html: string) => html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const row = (s: AttackLog | null, x: { all?: Row[]; offline?: boolean; hidden?: boolean; at?: string } = {}) => renderToStaticMarkup(<NumberRow all={x.all ?? all} s={s} offline={!!x.offline} hidden={x.hidden} now={Date.parse(x.at ?? "2026-12-28T06:10:00Z")} />);

test("the row shows the file's numbers and the live count of this version of the lock, each with its other side and its proof", () => {
  const html = row({ ...log, earlier: [{ ...log, started_at: "2026-12-26T17:00:00Z" }] });
  const open = "Of the same attacks on the pool without a lock, 159 of 160 were paid.", below = worstStory(worstJson) ? `The live count is from our own test pool with the first version of the lock. ${open}` : `${open} Two price sources that lie together get past this lock.`;
  expect(plain(html)).toBe(`$1.5 million made up the other side 0 of 240 attacks paid old lock ${below} See every round`);
  expect(html).toContain('href="https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/X.md"');
  expect(html).toContain('href="https://example.org/log"');
});

test("an attack that paid is in the big number, and it loses its good colour", () => {
  const html = row({ ...log, ways: [{ ...log.ways[0], through_door: n(80, 2) }] });
  expect(plain(html)).toContain("2 of 160 attacks paid");
  expect(html).toContain('class="bad"');
  expect(html).not.toContain('class="good"');
});

test("the live number stays hidden until the log was read. The saved copy and an old count say when they were made", () => {
  expect(row(log, { hidden: true }).match(/<li style="visibility:hidden">/g)).toHaveLength(1);
  expect(plain(row(log, { offline: true }))).toContain("Counted on 28 Dec 2026, 06:00 UTC. The newest count can&#x27;t be read right now.");
  expect(plain(row(log, { at: "2026-12-28T09:00:00Z" }))).toContain("Counted on 28 Dec 2026, 06:00 UTC. See");
  expect(plain(renderToStaticMarkup(<LockRow s={log} offline />))).toMatch(/^0 of 240 .* counted on 28 Dec 2026, 06:00 UTC 159 of 160 same attacks paid without the lock/);
});

test("without a log or without the file only what is known shows, and a broken file shows nothing", () => {
  expect(plain(row(null))).toBe("$1.5 million made up the other side");
  expect(plain(row(log, { all: [] }))).toMatch(/^0 of 240 thefts paid by our test pool with the lock/);
  expect(asRows(all)).toEqual(all);
  for (const bad of [null, {}, [], [all[0]], [all[1], all[1]], [{ ...all[0], number: "" }, all[1]], [{ ...all[0], number: "many" }, all[1]], [{ ...all[0], beside: "" }, all[1]], [{ ...all[0], number: 5 }, all[1]]]) expect(asRows(bad)).toEqual([]);
});

test("what $100 borrows at both locks never stands without its limit", () => {
  const limit = `${HELD} The test`;
  expect(plain(row(log, { all: [{ ...all[0], number: "$900 → $6" }, all[1]] }))).toContain(limit);
  expect(plain(row(log))).not.toContain(limit);
});
