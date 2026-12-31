import { expect, test } from "vitest";
import { render } from "../../test/text";
import { race } from "../lib/race";
import { Stop } from "./Stop";

test("the emergency stop page says it is our first try and points to the lock", () => {
  const { html, text } = render(<Stop arg="" />);
  expect(text).toContain("The emergency stop, for pools that want no lock");
  expect(text).toContain("That is a race, and the attacker can win it.");
  expect(html).toContain('href="#/door"');
});

test.skipIf(!race?.february)("the two-pool comparison is counted from the race record", () => {
  const f = race!.february!,
    { text } = render(<Stop arg="" />);
  expect(text).toContain(`Blend’s check alone ${f.paid_with_check_only} / ${f.rounds} bad loans paid out`);
  expect(text).toContain(`Blend + our stop ${f.paid_with_firebreak} / ${f.rounds} bad loans paid out`);
});

test("the dry run starts at step 1 of 6, a refused false alarm, linked to its recorded transaction", () => {
  const { html, text } = render(<Stop arg="" />);
  expect(text).toContain("01 / 06 Normal A false alarm fails.");
  expect(text).toContain("Trigger refused");
  expect(html).toMatch(/href="https:\/\/stellar\.expert\/explorer\/testnet\/tx\/46c95432[0-9a-f]{56}"/);
  expect(text).not.toContain("Recorded receipt unavailable");
});
