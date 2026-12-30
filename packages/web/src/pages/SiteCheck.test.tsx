import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { checksOf } from "../lib/site-check";
import { LastSiteCheck } from "./SiteCheck";

// Three lines as the job writes them to site-check.jsonl, the last one half written by a push that broke off.
const RECORDED = [
  '{"at":"2026-12-30T10:22:41.120Z","commit":"dccc1db7a0000000000000000000000000000000","site":"index-AbC.js","pass":true,"seconds":24.3,"answer":11.2,"why":"","job":"https://github.com/Dakshhhhh-ops/firebreak/actions/runs/1"}',
  '{"at":"2026-12-30T11:22:39.004Z","commit":null,"site":"index-AbC.js","pass":false,"seconds":71.8,"answer":12.0,"why":"the honest loans were not both lent: Honest loan of 5 XLM: Lent / Honest loan of 5 XLM: Didn\'t run","job":null}',
  '{"at":"2026-12-30T12:2',
].join("\n");
const NOW = Date.parse("2026-12-30T11:40:00Z");
const plain = (html: string) =>
  html
    .split(/<[^>]*>/)
    .join("")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"');

test("the line counts every recorded check and shows the last failure, not an older pass", () => {
  const checks = checksOf(RECORDED);
  expect(checks).toHaveLength(2);
  const text = plain(renderToStaticMarkup(<LastSiteCheck checks={checks} now={NOW} />));
  expect(text).toContain("Last site check 17 minutes ago: 1 of 2 passed.");
  expect(text).toContain("That last one failed: the honest loans were not both lent");
  expect(text).not.toContain("$0 stolen");
});

test("a pass says what was seen and how long it took", () => {
  const [first] = checksOf(RECORDED);
  const html = renderToStaticMarkup(<LastSiteCheck checks={[first]} now={NOW} />);
  expect(plain(html)).toContain(
    '1 of 1 passed. A new visitor pressed "Play it all": $0 stolen, both honest loans lent, in 24.3 s.',
  );
  expect(html).toContain("/blob/site-check/site-check.jsonl");
});

test("no checks, no line", () => {
  expect(renderToStaticMarkup(<LastSiteCheck checks={checksOf("")} now={NOW} />)).toBe("");
});
