import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { asTwins } from "../lib/twins";
import { Twins } from "./Twins";

// Made up, in the shape scripts/twins.ts writes. The real record comes from deployments/testnet.json.
const tx = (c: string, ok = true, error?: string) => ({
  hash: c.repeat(64),
  ledger: 1,
  closed_at: "2026-12-24T00:00:00.000Z",
  ok,
  ...(error && { error }),
});
const step = (part: string, pool: string, text: string, t: ReturnType<typeof tx>) => ({
  part,
  pool,
  step: text,
  expected: "",
  observed: "",
  pool_status: "1 Active",
  tx: t,
});
const round = (c: string, winner: string, lent_usd: number) => ({
  price: tx(c),
  borrow: tx("7", winner === "attacker"),
  trigger: tx("8"),
  winner,
  lent_usd,
  borrow_seconds: 5,
  trigger_seconds: 10,
  borrow_order: 1,
  trigger_order: 2,
});
const record = {
  contracts: { control_pool: { id: `C${"A".repeat(55)}` }, protected_pool: { id: `C${"B".repeat(55)}` } },
  scale: "All amounts are 1/1000 of February.",
  loans: [{ usd: 10871 }],
  steps: [
    step("attack", "both", "Bad price published", tx("a")),
    step("attack", "protected", "Trigger", tx("b")),
    step("attack", "control", "Loan 1", tx("c")),
    step("attack", "protected", "Loan 1", tx("d", false, "contract #1206")),
    step("honest", "both", "An ordinary move", tx("e")),
  ],
  summary: { control: { lent_usd: 10871, refused_usd: 0 }, protected: { lent_usd: 0, refused_usd: 10871 } },
  race: {
    rules: "Both only read the chain.",
    rounds: [round("1", "attacker", 10871), round("2", "firebreak", 0), round("3", "firebreak", 0)],
  },
};
const html = (x: unknown) => renderToStaticMarkup(<Twins t={asTwins(x)!} />);

test("shows what each pool lent, every transaction, and the scale", () => {
  const h = html(record);
  expect(h).toContain("<strong>$10,871</strong>");
  expect(h).toContain("<strong>nothing</strong>");
  expect(h).toContain("1/1000 of February");
  for (const c of "abcde123") expect(h).toContain(`/testnet/tx/${c.repeat(64)}`);
  expect(h.match(/tag rejected/g)).toHaveLength(1);
});

test("shows the rounds the attacker won", () => {
  expect(html(record)).toContain("Firebreak was first 2 times and the attacker 1 time<");
  expect(html(record)).toContain("lent $10,871 in total");
  expect(html({ ...record, race: undefined })).not.toContain("fast enough");
});

test("says so when Firebreak didn't help", () => {
  expect(html({ ...record, summary: { ...record.summary, protected: record.summary.control } })).toContain(
    "did not help",
  );
  expect(html(record)).not.toContain("did not help");
});

test("an absent or incomplete record gives nothing to show", () => {
  const { contracts: c, steps } = record;
  const bad: unknown[] = [
    undefined,
    null,
    {},
    { ...record, steps: undefined },
    { ...record, steps: [] },
    { ...record, summary: undefined },
    { ...record, summary: { control: record.summary.control } },
    { ...record, contracts: { control_pool: c.control_pool } },
    { ...record, contracts: { control_pool: c.control_pool, protected_pool: c.control_pool } },
    { ...record, steps: [{ ...steps[0], tx: { hash: "x", ok: true } }] },
    { ...record, loans: undefined },
    { ...record, steps: steps.slice(1) },
  ];
  for (const x of bad) expect(asTwins(x)).toBeNull();
  expect(asTwins({ ...record, race: { rules: "x", rounds: [] } })!.race).toBeUndefined();
});
