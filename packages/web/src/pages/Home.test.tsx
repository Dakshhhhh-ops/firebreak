import { expect, test } from "vitest";
import { render } from "../../test/text";
import { Home } from "./Home";

test("the replay starts with both pools side by side and nothing taken yet", () => {
  const { html, text } = render(<Home arg="" />);
  expect(html.match(/<h1/g)).toHaveLength(1);
  expect(text).toContain("One attack, two lending pools. One paid, one refused.");
  expect(text).toContain("Without Firebreak With Firebreak");
  // Before anyone presses play, no loan was asked and the attacker has nothing on either side.
  expect(text).toContain("Attacker got $0 $0");
  expect(text).not.toMatch(/Went through|Refused it/);
});

test("the February slider starts at a stop 60 seconds late, which blocks two of the three borrows", () => {
  const { text } = render(<Home arg="" />);
  expect(text).toContain("How fast would a stop have had to be in February?");
  expect(text).toContain("60 s after the pool accepted it");
  expect(text).toContain("2 of 3 borrows blocked");
  expect(text).toMatch(/1 14,000 USDC \$14,000 \S+ 23 s after the start point Went out/);
  expect(text).toContain("What is real and what was rebuilt");
});
