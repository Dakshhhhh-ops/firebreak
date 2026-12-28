// The real loans of the copied pool, on the contract files: without a lock, with the lock of eval/rehearsal, and with the lock of now.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { expect, test } from "vitest";
// @ts-expect-error The build script has no types.
import { realDays } from "../../scripts/real-pool.mjs";
import site from "../generated/realloans.json";
import data from "../generated/realpool.json";
import totals from "../generated/realtotals.json";
import type { Codes, Copy } from "./copy";
import { type Days, runAll } from "./loans";

const root = new URL("../../../../", import.meta.url),
  json = (f: string) => JSON.parse(readFileSync(new URL(f, root), "utf8"));
const module = (f: string) => new WebAssembly.Module(readFileSync(new URL(f, root)));
const text = (f: string) => readFileSync(new URL(f, root), "utf8"),
  all = realDays(text, gunzipSync(readFileSync(new URL("eval/real-loans/prices-exchanges.csv.gz", root))).toString());
const days = all as unknown as Days,
  copy = data as unknown as Copy;
const codes = Object.fromEntries(
  ["pool", "price", "admin", "engine", "switch", "lock"].map((n) => [
    n,
    module(`packages/web/public/contracts/${n}.wasm`),
  ]),
) as unknown as Codes;
const txs = (r: { n: number }[]) => r.map((x) => all.loans[x.n].tx);

test("without a lock all 794 end as on the main network, to the last digit", () => {
  expect(runAll(codes, copy, days, false)).toEqual({
    all: 794,
    same: 794,
    stayed: 79,
    repaid: 715,
    repaidThrough: 715,
    refused: [],
  });
});

test("with the lock before this one: the same refusal as on Stellar's own host", () => {
  const got = runAll({ ...codes, lock: module("deployments/wasm/firebreak_door.wasm") }, copy, days, true),
    want = json("eval/rehearsal/results.json")["fixed-v2.1"].ceilings["5% of the deposits"];
  expect(txs(got.refused)).toEqual(want.refused.map((r: { tx: string }) => r.tx));
  expect([got.same, got.stayed, got.repaidThrough]).toEqual([793, want.stayed_open.loans, want.repaid_at_once.through]);
});

test("with the lock of now: one over the ceiling, and three that the worst price doesn't cover", () => {
  const got = runAll(codes, copy, days, true);
  expect(got.refused.map((r) => r.answer).sort()).toEqual(["error 2", "error 8", "error 8", "error 8"]);
  expect([got.same, got.repaidThrough]).toEqual([790, 715]);
  expect(totals).toEqual({
    from: days.loans[0].at,
    to: days.loans.at(-1)!.at,
    all: 794,
    same: 794,
    stayed: 79,
    repaid: 715,
    ceiling: 1,
    worst: 3,
  });
});

test("the site's file holds no transaction, no account and none of the refused loans, and the rest ends the same", () => {
  const refused = runAll(codes, copy, days, true).refused.map((r) => days.loans[r.n].at),
    mine = site as unknown as Days,
    h = JSON.stringify(site);
  expect(h).not.toMatch(/[0-9a-f]{64}|\b[GCM][A-Z2-7]{55}|"tx"/);
  expect(mine.loans.filter((l) => refused.includes(l.at))).toEqual([]);
  const want = { all: 790, same: 790, stayed: 75, repaid: 715, repaidThrough: 715, refused: [] };
  expect([runAll(codes, copy, mine, false), runAll(codes, copy, mine, true)]).toEqual([want, want]);
});
