import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import ladder from "../generated/ladder.json";
import { Ladder, named } from "./Ladder";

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
