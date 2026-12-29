// The page "Run our tests": the stand-in network with the deployed files, the attacks on it, and the numbers it uses.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { expect, test, vi } from "vitest";
import { attempt, type Kind, KINDS } from "./attack";
import { check } from "./checks";
import { fileIn, getCodes } from "./codes";
import { Host } from "./host";
import { own } from "./own";
import { broken, type Planted } from "./planted";
import { CONTRACTS, SETTINGS } from "./settings";
import { add, merge, sum, type Tally } from "./tally";
import { type Codes, World } from "./world";

const read = (f: string) => readFileSync(new URL(`../../../../${f}`, import.meta.url)),
  module = (f: string) => new WebAssembly.Module(read(f));
const codes: Codes = {
  lock: module(CONTRACTS.lock.file),
  engine: module(CONTRACTS.engine.file),
  pool: module(CONTRACTS.pool.file),
};
const w = new World(codes, SETTINGS);
const run = (seed: number, from: number, to: number) => {
  const t: Tally = {};
  for (let n = from; n < to; n++) add(t, attempt(w, seed, n), n);
  return t;
};
const LIES = (Object.keys(KINDS) as Kind[]).filter((k) => KINDS[k].lie),
  LIMITS = LIES.filter((k) => "limit" in KINDS[k]);

test("the files and the settings are those of the record in deployments/testnet-worst-price.json", () => {
  const d = JSON.parse(read("deployments/testnet-worst-price.json").toString()),
    { contracts: c, policy: p } = d;
  for (const [ours, theirs] of [
    ["lock", c.new_lock],
    ["engine", c.engine],
    ["pool", c.new_pool],
  ] as const) {
    expect([CONTRACTS[ours].id, CONTRACTS[ours].sha256]).toEqual([theirs.id, theirs.wasm_sha256]);
    expect(createHash("sha256").update(read(CONTRACTS[ours].file)).digest("hex")).toBe(theirs.wasm_sha256);
  }
  for (const k of [
    "records",
    "min_history",
    "max_dev_bps",
    "ref_max_dev_bps",
    "require_ref",
    "level",
    "min_hold_ledgers",
    "normal_rounds",
    "band_bps",
  ] as const)
    expect([k, SETTINGS[k]]).toEqual([k, p[k]]);
  expect([String(SETTINGS.max_age), String(SETTINGS.max_age)]).toEqual([p.max_age, p.refs[0].max_age]);
  for (const r of d.rules)
    expect([r.cap, r.max_gap_bps]).toEqual([
      SETTINGS.cap[r.asset === c.collateral.id ? "collateral" : "loan"],
      SETTINGS.max_gap_bps,
    ]);
});

test("the same seed gives the same result, in whatever parts it is run", () => {
  const whole = run(7, 0, 400),
    parts = merge(merge(run(7, 0, 90), run(7, 250, 400)), run(7, 90, 250));
  const counts = (t: Tally) =>
    Object.fromEntries(
      Object.entries(t)
        .sort()
        .map(([k, x]) => [k, [x.tries, x.refused, x.got, x.lost.toFixed(4), x.worst?.n]]),
    );
  expect(counts(parts)).toEqual(counts(whole));
  expect(sum(whole, Object.keys(KINDS) as Kind[]).tries).toBe(400);
  expect(counts(run(8, 0, 400))).not.toEqual(counts(whole));
});

test("no lie gets money except at the known limits, and there some do", () => {
  const t = run(1, 0, 1500);
  for (const k of LIES) if (!LIMITS.includes(k)) expect([k, t[k]!.got]).toEqual([k, 0]);
  expect(sum(t, LIMITS).got).toBeGreaterThan(0);
  expect(sum(t, LIES).without).toBeGreaterThan(100_000);
  expect(t.honest!.refused).toBeLessThan(t.honest!.tries / 10);
});

test("the checks find nothing wrong with the lock, and notice the one without the rule", () => {
  for (let n = 0; n < 280; n++) expect([n, check(w, SETTINGS, 3, n).wrong]).toEqual([n, null]);
  const old = new World({ ...codes, lock: module("deployments/wasm/firebreak_door.wasm") }, SETTINGS);
  expect(Array.from({ length: 28 }, (_, n) => check(old, SETTINGS, 3, n).wrong).filter(Boolean).length).toBeGreaterThan(
    3,
  );
});

test("the visitor's attack: 19 false prices are refused, 20 beat the lock, one source never does", () => {
  const a = { who: "both", times: 100, rounds: 19, brings: 100, asks: 5000 } as const,
    v = own(w, a);
  expect(v.lock.answer).toEqual({ ok: false, by: "error", why: 8 });
  expect(v.open.lost).toBeCloseTo(4900);
  expect(v.each.findIndex((c) => c.lost > 0.01)).toBe(20);
  expect(own(w, { ...a, rounds: 20 }).lock.lost).toBeCloseTo(4900);
  expect(own(w, { ...a, who: "first" }).each.every((c) => !c.lost)).toBe(true);
});

test("the stand-in refuses a file that asks for a function it doesn't have", () => {
  // The smallest file with one import, x.y.
  const file = new WebAssembly.Module(
    Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 0x60, 0, 0, 2, 7, 1, 1, 120, 1, 121, 0, 0),
  );
  expect(() => new Host().add("1x", file)).toThrow(/no function x\.y/);
});

test("the files come from the network, or from our copy, and another file is not run", async () => {
  const files = {
    lock: read(CONTRACTS.lock.file),
    engine: read(CONTRACTS.engine.file),
    pool: read(CONTRACTS.pool.file),
  };
  const entry = (b: Buffer) => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(b.length);
    return Buffer.concat([Buffer.from("0000000700000001", "hex"), size, b, Buffer.alloc(3)]);
  };
  expect(Buffer.from(fileIn(entry(files.lock))!).equals(files.lock)).toBe(true);
  const site = (change?: Buffer) => async (url: string) => {
    const n = /contracts\/(\w+)\.wasm/.exec(url)?.[1] as keyof typeof files | undefined;
    if (!n) throw new Error("offline");
    return new Response(new Uint8Array(change ?? files[n]));
  };
  const rpc = async () =>
    Response.json({ result: { entries: Object.values(files).map((b) => ({ xdr: entry(b).toString("base64") })) } });
  expect(Object.values(await getCodes(rpc as unknown as typeof fetch)).map((x) => x.from)).toEqual([
    "network",
    "network",
    "network",
  ]);
  expect(Object.values(await getCodes(site() as unknown as typeof fetch)).map((x) => x.from)).toEqual([
    "copy",
    "copy",
    "copy",
  ]);
  await expect(getCodes(site(files.engine) as unknown as typeof fetch)).rejects.toThrow(/another hash/);
});

test("a planted mistake loads whether or not the server unpacks it, another file doesn't, and the tests notice it", async () => {
  const p = (JSON.parse(String(read("packages/web/public/planted/list.json"))) as Planted[]).find(
      (x) => x.id === "D15",
    )!,
    packed = read("packages/web/public/planted/D15.gz");
  const serve = (b: Buffer) => vi.stubGlobal("fetch", async () => new Response(new Uint8Array(b)));
  serve(packed);
  await broken(p);
  serve(gunzipSync(packed));
  const bad = new World({ ...codes, lock: await broken(p) }, SETTINGS);
  expect(check(bad, SETTINGS, 1, 20).wrong).toMatch(/above the ceiling together: it went through/);
  serve(read("packages/web/public/planted/D16.gz"));
  await expect(broken(p)).rejects.toThrow(/not the one in our list/);
  vi.unstubAllGlobals();
});
