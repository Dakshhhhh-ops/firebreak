import { expect, test } from "vitest";
import { render } from "../../test/text";
import { race } from "../lib/race";
import { Prepared } from "./Prepared";

test.skipIf(!race)("the race table has one row per setup, and its two counts add up to its rounds", () => {
  const { text } = render(<Prepared />);
  expect(text).toContain("The emergency stop alone does not reliably beat a prepared attacker.");
  for (const s of race!.setups)
    expect(text).toMatch(
      new RegExp(` ${s.attacker_won} of ${s.rounds} ${s.rounds - s.attacker_won} of ${s.rounds}( |$)`),
    );
});
