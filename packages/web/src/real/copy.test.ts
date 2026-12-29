// The copy of the real pool: what the page tells, run on the contract files.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import data from "../generated/realpool.json";
import { type Codes, type Copy, RealCopy } from "./copy";
import { value } from "./entries";
import { ASKS, BRINGS, HONEST, type Lie, story, TAKES, TIMES } from "./scene";

const copy = data as unknown as Copy,
  file = (n: string) => readFileSync(new URL(`../../public/contracts/${n}.wasm`, import.meta.url));
const NAMES = ["pool", "price", "admin", "engine", "switch", "lock"] as const;
const codes = Object.fromEntries(NAMES.map((n) => [n, new WebAssembly.Module(file(n))])) as Codes;
const of = (lie: Lie) => story(codes, copy, lie),
  no = (why: number | null) => ({ ok: false, by: "error", why });

test("the programs are the ones that the main network has at these addresses", () => {
  const saved = JSON.parse(
    readFileSync(new URL("../../../../eval/rehearsal/fixed-v2.1.json", import.meta.url), "utf8"),
  );
  for (const n of ["pool", "price", "admin"] as const) {
    const hash = createHash("sha256").update(file(n)).digest("hex");
    expect([hash, copy.code[n]]).toEqual([saved.code_sha256[copy.ids[n]], hash]);
  }
  expect([copy.ids.pool, copy.ledger]).toEqual([saved.pool, saved.ledger]);
});

test("one source lies: the pool's own rule stops the first false price only, the lock both", () => {
  const { open, lock } = of("one");
  expect([open.honest.got, lock.honest.got]).toEqual([HONEST, HONEST]);
  expect(open.early).toEqual({ answer: no(null), got: 0 });
  expect(open.late).toEqual({ answer: { ok: true }, got: ASKS });
  for (const x of [lock.early, lock.late]) expect(x).toEqual({ answer: { ok: false, by: "lock", why: 2 }, got: 0 });
  expect(lock.around).toEqual({ answer: no(1206), got: 0 });
});

test("every source suddenly lies: the look back at old prices stops it", () => {
  const { open, lock } = of("all");
  expect(open.late.got).toBe(ASKS);
  expect(lock.late).toEqual({ answer: no(8), got: 0 });
  expect(lock.around!.got).toBe(0);
});

test("our two losses: a lie as long as the history, and security that leaves straight at the pool", () => {
  const long = of("long"),
    out = of("out");
  expect([long.open.late.got, long.lock.late.got]).toEqual([ASKS, ASKS]);
  expect([out.open.late.got, out.lock.late.got]).toEqual([TAKES, TAKES]);
  // At the true price what is left doesn't cover the debt.
  expect((BRINGS - TAKES) * out.price).toBeLessThan(HONEST);
});

test("the lock holds up to 20 false prices and pays at the 21st, and the price comes back for honest people", () => {
  for (const [n, got] of [
    [19, 0],
    [20, 0],
    [21, ASKS],
  ]) {
    const w = new RealCopy(codes, copy);
    w.lockIn();
    w.next();
    for (let i = 0; i < n; i++) w.next(TIMES, TIMES);
    expect(w.borrow("lock", "thief", BRINGS, ASKS).got, `${n} rounds`).toBe(got);
  }
  const w = new RealCopy(codes, copy);
  w.lockIn();
  w.next();
  w.next(TIMES);
  w.next(TIMES);
  w.next();
  w.next();
  expect(w.borrow("lock", "honest", BRINGS, HONEST).got).toBe(HONEST);
});

test("a stored map in another order than the network's is not loaded", () => {
  expect(() =>
    value([
      "map",
      [
        [["u32", "2"], ["void"]],
        [["u32", "1"], ["void"]],
      ],
    ]),
  ).toThrow("order");
});
