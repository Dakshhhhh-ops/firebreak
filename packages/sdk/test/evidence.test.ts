import { expect, it } from "vitest";
import { evidenceBytes, type EvidenceInput } from "../src/evidence.ts";

// The hash of the worked example is checked in sdk.test.ts. Here its 208 bytes, from docs/handoff/contracts.md.
const ONE = 10n ** 14n,
  now = 1_771_707_300n;
const example: EvidenceInput = {
  opened_ts: now,
  resolution: 300n,
  policy: {
    records: 3,
    min_history: 2,
    max_dev_bps: 750,
    max_age: 600n,
    ref_max_dev_bps: 697,
    require_ref: false,
    level: 2,
    min_hold_ledgers: 360,
    normal_rounds: 2,
    band_bps: 750,
  },
  rounds: [
    [100n * ONE, 20n],
    [ONE, 320n],
    [(ONE * 101n) / 100n, 620n],
    [(ONE * 99n) / 100n, 920n],
  ].map(([price, ago]) => ({ price, timestamp: now - ago })),
  refs: [{ position: 1, price: ONE, timestamp: now, max_age: 3600n }],
};
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

it("lays out the documented bytes", () => {
  expect(hex(evidenceBytes(example))).toBe(
    "464245564944303100000000699a1ba40000000300000002000002ee00000000" +
      "00000258000000000000012c000002b900000000000000020000016800000002" +
      "000002ee000000040000000000000000002386f26fc1000000000000699a1b90" +
      "000000000000000000005af3107a400000000000699a1a640000000000000000" +
      "00005bdbe51f500000000000699a1938000000000000000000005a0a3bd53000" +
      "00000000699a180c0000000100000001000000000000000000005af3107a4000" +
      "00000000699a1ba40000000000000e10",
  );
});

it("writes 128-bit prices in two's complement", () => {
  const price = (p: bigint) =>
    hex(evidenceBytes({ ...example, rounds: [{ price: p, timestamp: 0n }], refs: [] })).slice(144, 176);
  expect(price(-1n)).toBe("f".repeat(32));
  expect(price(2n ** 64n + 5n)).toBe("00000000000000010000000000000005");
});
