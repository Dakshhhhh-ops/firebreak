import { expect, test } from "vitest";
import { render } from "../../test/text";
import { Live } from "./Live";

test("the live page offers the visitors' pool first, still reading it, since nothing is fetched yet", () => {
  const { text } = render(<Live />);
  expect(text).toContain("Attack a test pool, then pull the emergency stop yourself");
  expect(text).toContain("Reading the visitors' pool from testnet…");
  expect(text.indexOf("Run the attack yourself")).toBeLessThan(text.indexOf("Two pools, one attack"));
});

test("in the recorded twin run the pool without Firebreak paid all three February loans, and the one with it refused them", () => {
  const { text } = render(<Live />);
  expect(text.match(/February loan \d of 3: \S+ \w+ Without Firebreak Went through/g)).toHaveLength(3);
  expect(text.match(/February loan \d of 3: \S+ \w+ With Firebreak Rejected \(contract #1206\)/g)).toHaveLength(3);
  // A large but ordinary move is no reason to stop: the trigger was refused and the user's loan went through.
  expect(text).toMatch(/Trigger after the ordinary move, sent by an outsider With Firebreak Rejected \(contract #3\)/);
  expect(text).toMatch(/Trigger at a normal price rejected, nothing stored Rejected NotTripped \(contract #3\)/);
});
