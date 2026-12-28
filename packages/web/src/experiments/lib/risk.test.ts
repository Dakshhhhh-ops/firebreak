import { expect, test } from "vitest";
import { Asset, Networks } from "@stellar/stellar-sdk";
import { depth, issuer } from "../../lib/depth";
import { assess, initial } from "./risk";
import capture from "../../generated/risk.json";

const sample = () => structuredClone(capture);
test("the quote asset is the USDC token used in the census", () => {
  expect(new Asset("USDC", issuer).contractId(Networks.PUBLIC)).toBe(
    "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
  );
});
test("count counter units exactly, include the boundary and exclude the next level", () => {
  const book = sample();
  book.bids = [100, 99, 98].map((n) => ({ price_r: { n, d: 100 }, price: String(n / 100), amount: "0.1000001" }));
  expect(depth(book, 100)).toMatchObject({ levels: 2, units: 2000002n });
  expect(depth(book, 99)?.units).toBe(1000001n);
  expect(assess(book, { ...initial, required: 1, maxGap: 10000 })?.status).toBe("Insufficient bids");
});
test("reject other markets, malformed quantities, unsorted and duplicate levels", () => {
  const b = sample();
  b.counter.asset_issuer = "unknown";
  expect(depth(b, 100)).toBeNull();
  for (const amount of ["NaN", "-1.0000000", "1.00000001"]) {
    const b = sample();
    b.bids[0].amount = amount;
    expect(depth(b, 100)).toBeNull();
  }
  const bad = sample();
  bad.bids[1] = bad.bids[0];
  expect(depth(bad, 100)).toBeNull();
  expect(depth({ ...sample(), bids: sample().bids.reverse() }, 100)).toBeNull();
});
test("incomplete evidence cannot pass", () => {
  const s = sample();
  expect(assess({ ...s, now: s.now + 601 })).toBeNull();
  expect(assess({ ...s, reference: s.primary })).toBeNull();
  expect(assess({ ...s, ledger: s.primary.ledger + 25 })).toBeNull();
  expect(assess({ ...s, venue: { ...s.venue, price: "NaN" } })).toBeNull();
  expect(assess({ ...s, reference: { ...s.reference, ts: s.now + 1 } })).toBeNull();
});
test("changing spread or depth cannot rewrite the evidence", () => {
  const s = sample();
  const result = assess(s)!;
  expect(result.quotes).toHaveLength(3);
  expect(result.curve.map((p) => p.amount)).toEqual(result.curve.map((p) => p.amount).sort((a, b) => a - b));
  expect(assess({ ...s, venue: { ...s.venue, price: "10" } })?.status).toBe("Prices diverge");
  expect(s).toEqual(capture);
});
test("a truncated book only establishes a lower bound", () => {
  const s = sample();
  s.bids = Array.from({ length: 100 }, (_, i) => ({
    price_r: { n: 100000 - i, d: 100000 },
    price: "1",
    amount: "1.0000000",
  }));
  expect(assess(s, { ...initial, maxGap: 10000 })?.status).toBe("Depth uncertain");
});
