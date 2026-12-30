// On real recorded answers of mainnet (packages/web/test), so it runs offline.
import { readFileSync } from "node:fs";
import { Address, nativeToScVal, Networks, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import { type Recording, replayTransport, type Transport } from "../../census/src/transport";
import { check, explain, LOCK_V3, lockTtl } from "../src/check";
import { run } from "../src/main";

const recorded = (f: string) => JSON.parse(readFileSync(new URL(`../../web/test/${f}`, import.meta.url), "utf8"));
const prices = recorded("price-recorded.json") as { rec: Recording; time: number };
const pool = recorded("verdict-recorded.json") as Recording;
const closed = Number(
  (Object.entries(pool).find(([k]) => k.includes("getHealth"))![1] as { latestLedgerCloseTime: string })
    .latestLedgerCloseTime,
);
const asset = { transport: replayTransport(prices.rec), clock: () => prices.time };
const FIXED = "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO";
const dead: Transport = {
  getJson: async () => {
    throw new Error("connect ECONNREFUSED");
  },
  rpc: async () => {
    throw new Error("connect ECONNREFUSED");
  },
};

/** The pool's recording, with the newest XLM price of the feed three times too high. */
const jumped = (): Transport => {
  const base = replayTransport(pool);
  return {
    ...base,
    rpc: async (url, method, params) => {
      const r = (await base.rpc(url, method, params)) as { results?: { xdr: string }[] };
      if (method !== "simulateTransaction") return r;
      // As packages/web/src/api/verdict.test.ts reads a call.
      const tx = TransactionBuilder.fromXDR((params as { transaction: string }).transaction, Networks.PUBLIC) as any;
      const fn = JSON.parse(JSON.stringify(tx.operations[0].func.toJson())).invoke_contract.function_name,
        raw = tx.operations[0].func.value ?? tx.operations[0].func.invokeContract,
        args = (raw.args as xdr.ScVal[]).map(scValToNative);
      if (fn !== "prices" || String(args[0]) !== "Other,XLM") return r;
      const rounds = scValToNative(xdr.ScVal.fromXDR(r.results![0].xdr, "base64")) as {
        price: bigint;
        timestamp: bigint;
      }[];
      const out = rounds.map((x, i) =>
        nativeToScVal(i ? x : { ...x, price: x.price * 3n }, {
          type: { price: ["symbol", "i128"], timestamp: ["symbol", "u64"] },
        }),
      );
      return { ...r, results: [{ xdr: xdr.ScVal.scvVec(out).toXDR("base64") }] };
    },
  };
};

test("an asset: the lock would let it through, with the price, the sources and the ledger", async () => {
  const r = await check("XLM", asset);
  expect([r.kind, r.refuses, r.code]).toEqual(["asset", false, null]);
  expect(r.line).toMatch(/^XLM: the lock would let it through now\. /);
  expect(r.line).toMatch(/Now 0\.\d+ USD, \d+ s old; .*Reflector.*\n {2}Ledger \d+, 2026-/s);
});

test("a pool by name or address: each price judged by the frozen rule", async () => {
  for (const t of ["FixedV2.1", "fixedv2.1", FIXED]) {
    const r = await check(t, { transport: replayTransport(pool), clock: () => closed + 5 });
    expect([r.kind, r.refuses, r.code]).toEqual(["pool", false, null]);
    expect(r.line.split("\n")[0]).toBe(`FixedV2.1 (${FIXED}): the lock would let every price through now.`);
    expect(r.line).toContain("  XLM: passes.");
  }
});

test("a jumped price: refused with 7302 and the reason", async () => {
  const r = await check("FixedV2.1", { transport: jumped(), clock: () => closed + 5 });
  expect([r.refuses, r.code]).toEqual([true, 7302]);
  expect(r.line).toContain("the lock would refuse XLM now.");
  expect(r.line).toContain("XLM: refused, 7302 Abnormal. The newest price is too far from the median");
  expect(r.line).toContain("USDC: passes.");
});

test("no network: it can't tell, says why, and never says the price is fine", async () => {
  for (const t of ["XLM", "FixedV2.1"]) {
    const r = await check(t, { transport: dead });
    expect([r.refuses, r.code]).toEqual([null, null]);
    expect(r.line).toMatch(/CAN'T TELL\. Mainnet could not be read.*Cause: connect ECONNREFUSED\./);
  }
});

test("the command: exit 0 for an answer, 2 for no network or a wrong command, --json for scripts", async () => {
  const out: string[] = [],
    print = (l: string) => out.push(l);
  expect(await run(["XLM"], print, asset)).toBe(0);
  expect(await run(["XLM", "--json"], print, asset)).toBe(0);
  expect(JSON.parse(out[1])).toMatchObject({ target: "XLM", kind: "asset", refuses: false, verdict: "ok" });
  expect(await run(["XLM"], print, { transport: dead })).toBe(2);
  expect(await run(["--wrong"], print)).toBe(2);
  expect(await run([], print)).toBe(2);
  expect(await run(["--help"], print)).toBe(0);
  expect(out.at(-1)).toContain("Read-only, nothing signed");
});

test("every refusal code is explained, and so is every reason word", () => {
  expect(explain(7302)).toMatch(/^7302 Abnormal: /);
  expect(explain("7304")).toMatch(/^7304 NoSecondSource: /);
  expect(explain("Stale")).toMatch(/^7303 CannotJudge: /);
  expect(explain(1)).toBeNull();
});

test("the test network's lock v3: the earlier of its instance and its code, as a date, or nothing if unreadable", async () => {
  const fake: Transport = {
    getJson: dead.getJson,
    rpc: async (_url, method, params) => {
      if (method === "getLatestLedger")
        return { sequence: 1000, closeTime: String(Date.parse("2027-01-01T00:00:00Z") / 1000) };
      const key = xdr.LedgerKey.fromXDR((params as { keys: string[] }).keys[0], "base64");
      if (key.type === "contractCode") return { entries: [{ liveUntilLedgerSeq: 1000 + 17280 * 10 }] };
      const inst = xdr.LedgerEntryData.contractData(
        new xdr.ContractDataEntry({
          ext: xdr.ExtensionPoint.v0(),
          contract: new Address(LOCK_V3).toScAddress(),
          key: xdr.ScVal.scvLedgerKeyContractInstance(),
          durability: xdr.ContractDataDurability.persistent,
          val: xdr.ScVal.scvContractInstance(
            new xdr.ScContractInstance({
              executable: xdr.ContractExecutable.contractExecutableWasm(Buffer.alloc(32, 7)),
              storage: null,
            }),
          ),
        }),
      );
      return { entries: [{ xdr: inst.toXDR("base64"), liveUntilLedgerSeq: 1000 + 17280 * 40 }] };
    },
  };
  expect(await lockTtl({ transport: fake })).toBe(
    "lock v3 stays on the test network until about 2027-01-11 (ledger 173800, at about 5 s a ledger).",
  );
  expect(await lockTtl({ transport: dead })).toBeNull();
});
