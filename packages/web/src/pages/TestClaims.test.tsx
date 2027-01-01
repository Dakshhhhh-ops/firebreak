import { expect, test } from "vitest";
import { render } from "../../test/text";
import packed from "../generated/receipts.json";
import { int } from "../lib/format";
import { type Packed, unpack } from "../lib/receipts";
import { all } from "./Proof";
import { TestClaims } from "./TestClaims";

test("before it runs, the check says how many claims and recorded transactions it will ask about, and shows no tally", () => {
  const records = packed ? unpack(packed as unknown as Packed) : [],
    { html, text } = render(<TestClaims />);
  expect(text).toContain(`about ${all.length} claims and ${int(records.length)} transactions that we recorded`);
  expect(html).toContain(">Check everything</button>");
  expect(text).not.toMatch(/confirmed|not reachable/);
  // What a browser can't check is said, with where to check it instead.
  expect(text).toContain("What still needs a terminal, and why");
  expect(html).toContain("docs/VERIFICATION.md");
});
