import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { roundOf, type Supply } from "../../../cli/src/alarm";
import type { PoolAnswer } from "../../../cli/src/check";
import { jumped } from "../../../cli/test/recorded";
import { type Recording, replayTransport, type Transport } from "../../../census/src/transport";
import { answer as verdictApi } from "../api/verdict";
import { AlarmView, LenderAlarm, notify } from "./LenderAlarm";

vi.spyOn(console, "error").mockImplementation(() => {});
// Mainnet's real answers for FixedV2.1 (as src/api/verdict.test.ts reads them), and the same with a jumped XLM price.
const pool = JSON.parse(
  readFileSync(new URL("../../test/verdict-recorded.json", import.meta.url), "utf8"),
) as Recording;
const closed = Number(
  (Object.entries(pool).find(([k]) => k.includes("getHealth"))![1] as { latestLedgerCloseTime: string })
    .latestLedgerCloseTime,
);
const FIXED = "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO";
const round = async (t: Transport) => {
  const a = await verdictApi("GET", `/?pool=${FIXED}`, { transport: t, clock: () => closed + 5 });
  expect(a.status).toBe(200);
  return roundOf(a.body as PoolAnswer);
};
const text = (h: string) =>
  h
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
const mine: Supply = { address: "GABC", tokens: [{ symbol: "USDC", amount: 10, usd: 10 }], usd: 10, ledger: 1 };
// It warns only: no advice, no amounts others could take, no lists of pools, no totals.
const NEVER = /withdraw|could borrow|at risk|protect|takeable|weak|lift/i;

test("a normal round, and a jumped price: the verdict, the round's age and the visitor's own supply", async () => {
  const ok = await round(replayTransport(pool)),
    bad = await round(jumped());
  const a = text(
    renderToStaticMarkup(<AlarmView reading={{ kind: "done", round: ok, at: 0 }} supply={null} address={null} />),
  );
  expect(a).toContain("The rule would let it through now.");
  expect(a).toMatch(/round of 2026-.* IST, \d+ s old, ledger \d+: the rule would let every price through\./);
  const b = text(
    renderToStaticMarkup(<AlarmView reading={{ kind: "done", round: bad, at: 0 }} supply={mine} address="GABC" />),
  );
  expect(b).toContain("The rule would refuse a price now.");
  expect(b).toContain("XLM: 7302 Abnormal.");
  expect(b).toContain("GABC has supplied 10 USDC here, worth $10.00 at the pool's own price");
  for (const t of [a, b]) expect(t).not.toMatch(NEVER);
});

test("a browser notification only for a new refusal, and only when allowed", async () => {
  const ok = await round(replayTransport(pool)),
    bad = await round(jumped());
  const made: { title: string; body: string }[] = [];
  const N = Object.assign(
    function (this: unknown, title: string, o: { body: string }) {
      made.push({ title, body: o.body });
    },
    { permission: "granted" },
  ) as unknown as typeof Notification;
  expect(notify(null, ok, N, null)).toBe(false);
  expect(notify(ok, bad, N, mine)).toBe(true);
  expect(notify(bad, bad, N, mine)).toBe(false);
  expect(notify(ok, bad, Object.assign(N, { permission: "default" }), null)).toBe(false);
  expect(notify(ok, bad, undefined, null)).toBe(false);
  expect(made).toHaveLength(1);
  expect(made[0].title).toBe("Lender alarm: FixedV2.1");
  expect(made[0].body).toContain("would refuse XLM (7302 Abnormal");
  expect(made[0].body).not.toMatch(NEVER);
});

test("the page itself: a form, the alerts button and no figure before the visitor asks", () => {
  const t = text(renderToStaticMarkup(<LenderAlarm />));
  expect(t).toContain("Lender alarm");
  expect(t).toContain("Start watching");
  expect(t).not.toMatch(/\$/);
  expect(t).not.toMatch(NEVER);
});
