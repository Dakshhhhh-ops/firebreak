import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import ladder from "../generated/ladder.json";
import { type Early, Ladder, type Live, type Named, named, Now } from "./Ladder";

test("each recorded answer is named as lock v3 names it, with its number and contract", () => {
  const l = ladder!;
  expect(named(l.both.answer, l.both.by, l.both.ok)).toEqual({ name: "NotCovered", code: 8, by: "lock v3" });
  expect(named(l.ceiling.answer, l.ceiling.by, l.ceiling.ok)).toEqual({ name: "OverCeiling", code: 2, by: "lock v3" });
  expect(named(l.one!.answer, l.one!.lock, l.one!.ok)).toEqual({
    name: "Refused(Abnormal)",
    code: 2,
    by: "a second copy of lock v3",
  });
  expect(named(l.held.answer, l.held.by, l.held.ok).name).toBe("Done");
  expect(named("contract #1224", null, false).code).toBe(1224);
  expect(named(l.stale!.answer, l.lock, l.stale!.ok)).toEqual({ name: "Refused(CannotJudge)", code: 3, by: "lock v3" });
});

test("every rung links its transaction or its test, and the live one waits for its answer", () => {
  const html = renderToStaticMarkup(<Ladder />);
  for (const s of [ladder!.both, ladder!.held, ladder!.ceiling, ladder!.honest, ladder!.one!, ladder!.stale!])
    expect(html).toContain(s.hash);
  expect(html).toContain("the_same_false_price_n_times_in_a_row");
  expect(html).toContain("Asking the test network");
});

const refused: Named = { name: "Refused(CannotJudge)", code: 3, by: "lock v3" },
  done: Named = { name: "Done", code: null, by: "lock v3" };
const at = (age: number, a = refused, h = refused): Live => ({
  ms: 900,
  age,
  written: 1_000_000,
  attack: a,
  honest: h,
});
const view = (live: Live | Early) => renderToStaticMarkup(<Now live={live} max={600} again={() => {}} />);

test("old prices lead with why every loan is refused and the button that writes new ones, the refusal smaller below", () => {
  const html = view(at(57 * 60 + 30));
  expect(html).toContain(
    "The test prices are 57 min old, so lock v3 would refuse every loan as CannotJudge (shown below). Press to write a fresh test price and ask again.",
  );
  expect(html).toMatch(/<button class="lead">Ask again<\/button>/);
  expect(html).not.toContain('class="primary"');
  expect(html.indexOf("Press to write")).toBeLessThan(html.indexOf('<p class="muted small">Big loan'));
});

test("after the press: the answers on the fresh price lead, the old refusal stays smaller underneath", () => {
  const html = view({ ...at(4, done, done), wrote: true, before: at(3420) });
  expect(html).toContain("A fresh fixed test price, written just now by your browser, then asked.");
  expect(html).not.toContain("Press to write");
  expect(html).toMatch(/<p role="status">Big loan: .*Done/);
  expect(html).toMatch(/<p class="muted small">Before, on test prices 57 min old: big loan .*Refused\(CannotJudge\)/);
});

test("a write that failed keeps the old-price view and says why", () => {
  const html = view({ ...at(3420), wrote: "the faucet is down" });
  expect(html).toContain("Press to write a fresh test price");
  expect(html).toContain("Your browser could not write a fresh test price: the faucet is down.");
});

test("before lock v3 answers, old prices already show the line and the button; fresh ones show nothing yet", () => {
  const html = view({ age: 3420, written: 1_000_000 });
  expect(html).toContain("The test prices are 57 min old, so lock v3 would refuse every loan as CannotJudge");
  expect(html).toMatch(/<button class="lead">Ask again<\/button>/);
  expect(html).toContain("Asking lock v3 for both loans");
  expect(html).not.toContain("Big loan:");
  expect(view({ age: 30, written: 1_000_000 })).toBe("");
});
