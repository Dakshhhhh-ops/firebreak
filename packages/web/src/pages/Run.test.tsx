import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";
import { inWords, linkTo, moreOn, nextStop, stopAt, stopsOn } from "../lib/tour";

const kept = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
});
const { finish, forget, read, touring } = await import("../lib/done");
const { Run, TourBar } = await import("./Run");
const { stepOf } = await import("./Rob");
beforeEach(() => forget());

const PAGES = ["famous", "copy", "check", "plan", "open", "limits", "proof", "rob", "test"],
  stops = stopsOn(PAGES),
  more = moreOn(PAGES),
  [rob, beat, proof, copy] = stops;
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const hub = () => renderToStaticMarkup(<Run stops={stops} more={more} />),
  bar = (page: string, arg = "") => renderToStaticMarkup(<TourBar stops={stops} page={page} arg={arg} />);
const hash = "a".repeat(64);

test("a step whose page doesn't exist is not offered, so no button is dead", () => {
  expect(stopsOn(["overview", "proof"]).map((s) => s.id)).toEqual(["proof"]);
  expect([...stops, ...more].map((s) => s.id)).toEqual([
    "rob",
    "beat",
    "proof",
    "copy",
    "plan",
    "open",
    "test",
    "limits",
    "check",
    "famous",
  ]);
  expect(stops.map(linkTo)).toEqual(["#/rob", "#/rob/always", "#/proof", "#/copy"]);
});

test("the tour stays short", () => {
  expect(stops.length).toBeLessThanOrEqual(4);
});

test("a newcomer sees every step with its time and what it sends, and nothing is marked", () => {
  const html = hub();
  for (const s of [...stops, ...more])
    for (const x of [s.name, s.does, inWords(s.seconds), linkTo(s)]) expect(html).toContain(x);
  expect(html).toContain("Start the tour");
  expect(html).not.toMatch(/Done|What you did|button again/);
});

test("a finished step shows what came out, with its transactions, and survives a reload", () => {
  finish("rob", "You stole $98.57 from the pool without a lock, and $0 from ours.", [hash]);
  expect(text(hub())).toContain("You stole $98.57 from the pool without a lock, and $0 from ours.");
  expect(hub()).toContain(`/testnet/tx/${hash}`);
  expect(hub().match(/<li class="done"/g)).toHaveLength(1);
  expect(read(kept.get("firebreak.run")!).done.rob.txs).toEqual([hash]);
  forget();
  expect(hub()).not.toContain("What you did");
});

test("whatever stands in the browser's storage, the page opens", () => {
  for (const junk of [
    null,
    "",
    "{",
    "null",
    "7",
    '{"done":7}',
    '{"done":{"rob":null,"x":{"result":1}}}',
    `{"done":{"rob":{"result":"r","at":1,"txs":["javascript:alert(1)"]}},"tour":"yes"}`,
  ])
    expect(read(junk)).toEqual({ done: {}, tour: false });
});

test("the tour's bar leads from step to step and ends at the list", () => {
  expect(bar("rob")).toBe("");
  touring(true);
  expect(text(bar("rob"))).toMatch(/^Step 1 of 4 Steal from two pools Skip : Beat our lock/);
  finish("rob", "You stole $98.57.");
  expect(text(bar("rob"))).toMatch(/^Step 1 of 4 You stole \$98\.57\. Next : Beat our lock/);
  expect(bar("rob", "always")).toContain('href="#/proof"');
  expect(text(bar("copy"))).toMatch(/^Step 4 of 4 Attack a copy of a real pool Skip Leave/);
  expect(bar("copy")).toContain('href="#/run"');
  finish("copy", "It paid.");
  expect(text(bar("copy"))).toMatch(/^Step 4 of 4 It paid\. Finish Leave/);
  expect(text(bar("check"))).toMatch(/^Your tour is waiting/);
  expect(bar("run")).toBe("");
  expect(text(bar("door"))).toMatch(/^Your tour is waiting Next : Beat our lock/);
});

test("the next step, and the step of an address", () => {
  expect([
    nextStop(stops, rob, {}),
    nextStop(stops, proof, {}),
    nextStop(stops, undefined, { rob: 1, beat: 1 }),
    nextStop(stops, copy, {}),
    nextStop(stops, rob, { beat: 1 }),
  ]).toEqual([beat, copy, proof, undefined, proof]);
  expect([stopAt(stops, "rob", "all"), stopAt(stops, "rob", "always"), stopAt(stops, "door", "")]).toEqual([
    rob,
    beat,
    undefined,
  ]);
});

test("only money that left our lock counts as beating it", () => {
  expect(stepOf({ lie: "always", got: { present: 98.57, new: 98.57 } })).toEqual([
    "beat",
    "You beat our lock. It paid you $98.57.",
  ]);
  expect(stepOf({ lie: "always", got: { present: 98.57, new: 0 } })).toBeNull();
  expect(stepOf({ lie: "all", got: { present: 98.57, new: 0 } })![1]).toBe(
    "You stole $98.57 from the pool without a lock, and $0 from ours.",
  );
  expect(stepOf({ lie: "one", got: { present: 0, new: 0 } })).toBeNull();
});
