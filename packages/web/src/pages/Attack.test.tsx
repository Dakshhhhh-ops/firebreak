import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import doorJson from "../generated/door.json";
import { asDoor } from "../lib/door";
import { FASTER, Scene, timed } from "./Attack";
import { Home } from "./Home";

const d = asDoor(doorJson);
// The first page plays the real record. If a new run ends another way, this says so before a visitor does.
test.skipIf(!d?.run)(
  "the first page plays the recorded attack, and the first refusal is on screen within 20 seconds",
  () => {
    const run = d!.run!,
      steps = timed(run),
      start = steps[0].at,
      end = steps.at(-1)!.at;
    const at = (s: number) => renderToStaticMarkup(<Scene d={d!} run={run} at={s} />);
    const n = (h: string) => ["Paid", "Refused"].map((word) => h.split(`>${word}</strong>`).length - 1);
    const refused = steps.find((s) => s.loan !== undefined && !s.usd)!.at;
    expect((refused - start) / FASTER).toBeLessThan(20);
    expect([n(at(-Infinity)), n(at(start)), n(at(end))]).toEqual([
      [0, 0],
      [1, 0],
      [4, 3],
    ]);
    expect(at(0)).toContain("It says the token is worth $106.74 instead of $1.057.");
    expect(at(end)).toContain("The attacker got $10,871 from one pool and $0 from the other.");
    for (const s of steps) expect(at(end)).toContain(`/testnet/tx/${s.tx.hash}`);
  },
);

test("the first page says who pressed the stop, where to try it, and what a pool that is already open can use", () => {
  const h = renderToStaticMarkup(<Home arg="" />);
  if (d?.run) {
    expect(h).toContain("No bot was running and nobody pressed a stop. The pool checked the price inside each loan.");
    expect(h).toContain('<a href="#/rob">try to steal from it yourself</a>');
  }
  expect(h).toContain('<a href="#/door/open-pools">it stops less there</a>. Or it installs our emergency stop');
});
