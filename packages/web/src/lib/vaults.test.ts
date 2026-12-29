import { scValToNative, type xdr } from "@stellar/stellar-sdk";
import { beforeEach, expect, test, vi } from "vitest";
import { asVaults, robVaults, type Run } from "./vaults";

/** A small stand-in for the test network. `spoil`: how many times another visitor sets the prices back just before our loans. `mixed`: how many honest loans meet one true and one false price. `broken`: the checked vault pays too. */
const net = vi.hoisted(() => {
  const start = () => ({
    bad: { A: false, B: false } as Record<string, boolean>,
    funded: new Set<string>(),
    tokens: {} as Record<string, number>,
    spoil: 0,
    mixed: 0,
    broken: false,
    silent: false,
    empty: "",
    fills: [] as string[],
    sent: [] as string[],
  });
  return { start, s: start() };
});
const id = (c: string) => ({ id: `C${c.repeat(55)}` });
const raw = {
  contracts: {
    collateral: id("X"),
    token_xlm: id("U"),
    feed_a: id("A"),
    feed_b: id("B"),
    plain: id("P"),
    checked: id("Q"),
  },
  asset: { code: "sUSTRY", issuer: "G" },
  prices: { normal: 1, bad: 100 },
  collateral: 10,
  loan: 500,
  small_loan: 5,
};
const d = asVaults(raw)!;

vi.mock("./chain", () => ({
  addr: (x: string) => x,
  stellarAsset: (x: string) => x,
  exists: async (who: string) => net.s.funded.has(who),
  fund: async (who: string) => {
    if (net.s.silent) throw new TypeError("Failed to fetch");
    net.s.funded.add(who);
  },
  buy: async (who: string, _: unknown, amount: string) => {
    net.s.tokens[who] = (net.s.tokens[who] ?? 0) + Number(amount);
  },
  throwawayKey: async (role: string) => role,
  simulate: async (c: string, fn: string, args: string[]) => ({
    value:
      fn === "lastprice"
        ? { price: BigInt(net.s.bad[c[1]] ? 100 : 1) * 10n ** 14n }
        : BigInt((c[1] === "X" ? (net.s.tokens[args[0]] ?? 0) : net.s.empty.includes(args[0][1]) ? 0 : 4_500) * 1e7),
  }),
  dryRunLike: async () => "like",
  movedTo: (_w: string, _t: string, events: number[]) => BigInt(Math.round((events[0] ?? 0) * 1e7)),
  submit: async (who: string, c: string, fn: string, args: xdr.ScVal[], _: unknown, sim?: unknown) => {
    const s = net.s,
      ok = (got = 0) => ({ hash: `${fn} ${c[1]}`, ok: true, code: null, events: [got] });
    s.sent.push(`${who} ${fn} ${c[1]}`);
    if (fn === "transfer") {
      const to = String(args[1])[1];
      s.fills.push(to);
      s.empty = s.empty.replace(to, "");
      return ok();
    }
    if (fn === "stage") {
      s.bad[c[1]] = scValToNative(args[0]);
      return ok();
    }
    const amount = Number(scValToNative(args[2])) / 1e7;
    if (amount === 500 && s.spoil > 0 && c[1] === "P") {
      s.spoil--;
      s.bad = { A: false, B: false };
    }
    if (amount === 5 && s.mixed > 0) {
      s.mixed--;
      throw new Error("The contract returned error 7302.");
    }
    const pays = amount <= 5 || (s.bad.A && (c[1] === "P" || s.broken));
    if (!pays && !sim) throw new Error("The contract returned error 2.");
    return pays ? ok(amount) : { hash: "no", ok: false, code: 2, events: [] };
  },
}));
const rob = async () => {
  let run: Run = { stage: "money" };
  await robVaults(d, (n) => {
    run = { ...run, ...n };
  });
  return run;
};
beforeEach(() => {
  net.s = net.start();
});

test("the plain vault pays at the false price, the checked one refuses, and both paid the honest loan before", async () => {
  const run = await rob();
  expect(run).toMatchObject({
    stage: "over",
    honest: { plain: { got: 5 }, checked: { got: 5 } },
    loans: { plain: { got: 500 }, checked: { got: 0, code: 2, hash: "no" } },
  });
  expect(run.trouble).toBeUndefined();
  // The key that robs the plain vault never takes an honest loan there: at the true price it owes too much.
  expect(net.s.sent.filter((x) => /borrow/.test(x)).sort()).toEqual([
    "second borrow P",
    "second borrow Q",
    "visitor borrow P",
    "visitor borrow Q",
  ]);
  expect(net.s.fills).toEqual([]);
  expect((await rob()).loans?.plain.got).toBe(500);
});

test("a refusal at the true price is not shown as one of the check", async () => {
  net.s.spoil = 2;
  net.s.mixed = 1;
  const run = await rob();
  expect(run.loans?.checked.code).toBe(2);
  expect(net.s.sent.filter((x) => x === "visitor stage A")).toHaveLength(5);
  net.s = net.start();
  net.s.spoil = 99;
  const spoiled = await rob();
  expect(spoiled.loans).toBeUndefined();
  expect(spoiled.trouble).toContain("shows nothing");
});

test("a checked vault that pays is shown, an empty one is filled, and no network is said", async () => {
  net.s.broken = true;
  net.s.empty = "PQ";
  expect((await rob()).loans?.checked.got).toBe(500);
  expect(net.s.fills.sort()).toEqual(["P", "Q"]);
  net.s = net.start();
  net.s.silent = true;
  expect(await rob()).toEqual({ stage: "over", trouble: "The test network can't be reached right now." });
});

test("a record that a visitor can't use is none", () => {
  for (const x of [null, {}, { ...raw, loan: 0 }, { ...raw, contracts: { ...raw.contracts, checked: { id: "" } } }])
    expect(asVaults(x)).toBeNull();
});
