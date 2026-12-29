import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { expect, test } from "vitest";
import plan from "../generated/plan.json";
import thresholds from "../generated/thresholds.json";
import rust from "../../test/big-tests-every-500.json";
import type { DecideCfg, Round } from "./decide";
import { type Kind, lends, lent, LEAD, LIMITS, play, priceOf, type Series, type Setup, shortest } from "./plan";
import { type PlanData, series, settingsFile } from "./plan-data";

const root = new URL("../../../../", import.meta.url),
  data = plan as PlanData;
const read = (p: string) => readFileSync(new URL(p, root));
const base: DecideCfg = { ...(thresholds as any).policy, ref_max_dev_bps: 0, require_ref: false };
const setup = (kind: Kind, c_factor = 90, limit = LIMITS[kind]): Setup => ({ kind, c_factor, limit });
const packed = (file: string) =>
  gunzipSync(readFileSync(new URL(`../../public/history/${file}`, import.meta.url))).toString();
const saved = (name: string) =>
  series(packed(data.rounds.file), packed(data.assets.find((a) => a.name === name)!.file));

/** All 13 months of the 11 assets that are offered, straight from the recorded files, and where the later part begins. */
function recorded() {
  const judged = JSON.parse(read("eval/results.json").toString()).assets.filter((a: any) => a.suitability === "fit");
  const ts: number[] = [],
    closed: number[] = [],
    prices: (bigint | null)[][] = judged.map(() => []),
    last: bigint[] = [];
  let later = 0;
  for (const file of ["calibration", "holdout"]) {
    later = ts.length;
    for (const line of gunzipSync(read(`crates/backfill/data/${file}.csv.gz`))
      .toString()
      .trim()
      .split("\n")) {
      const c = line.split(",");
      ts.push(Number(c[2]));
      closed.push(Number(c[2]) + Number(c[1]));
      judged.forEach((a: any, k: number) => {
        const x = c[3 + a.index];
        prices[k].push(x === "=" ? last[k] : x ? (last[k] = BigInt(x)) : null);
      });
    }
  }
  return { judged, later, all: prices.map((price): Series => ({ ts, closed, price })) };
}
const { judged, later, all } = recorded();

test("the lock turns away exactly as many honest loans as the Rust code of the big tests", () => {
  const sizes = [50, 80, 90, 95, 99, 100],
    refused = sizes.map(() => 0),
    dollar: Series = { ...all[0], price: all[0].ts.map(() => 10n ** 14n) };
  let loans = 0;
  for (const s of all)
    s.price.forEach((p, i) => {
      if (p === null || i < 20 || (s.ts[i] / 300) % rust.every) return;
      // Against the asset, and of the asset.
      for (const got of [
        lends(setup("lock"), base, s, null, i, sizes),
        lends(setup("lock"), base, dollar, s, i, sizes),
      ]) {
        loans++;
        got.forEach((ok, k) => (refused[k] += Number(!ok)));
      }
    });
  expect(sizes.map((size, k) => [size, loans, refused[k]])).toEqual(
    rust.loans.map(([size, n, by_the_check, by_the_worst_price]) => [size, n, by_the_check + by_the_worst_price]),
  );
}, 60_000);

test("the jump limit refuses exactly as many prices as the Rust code did", () => {
  all.forEach((s, k) => {
    let refused = 0,
      end = s.price.length;
    while (s.price[end - 1] === null) end--;
    const newest: Round[] = [];
    let seen = 0;
    for (let i = 0; i < end; i++) {
      if (s.price[i] !== null) {
        newest.unshift({ price: s.price[i]!, ts: s.ts[i] });
        newest.length = Math.min(newest.length, 2);
        seen++;
      }
      if (i >= later && seen >= 20) refused += Number(!priceOf(setup("jump"), base, s.closed[i], newest));
    }
    const want = judged[k].blend_rule;
    expect([k, refused]).toEqual([k, want.rounds_refused_for_deviation + want.rounds_refused_without_a_price]);
  });
});

test("three sources: the first price that a later one agrees with, as in contracts/fixtures/guarded-feed", () => {
  const now = 100_000,
    r = (price: number, age = 0): Round => ({ price: BigInt(price), ts: now - age });
  const ask = (a: Round, b: Round, c: Round) => priceOf(setup("three"), base, now, [a], b, c)?.map(Number) ?? null;
  expect(ask(r(1000), r(1001), r(1002))).toEqual([1000, 1000]);
  expect(ask(r(9999), r(1001), r(1002))).toEqual([1001, 1001]); // the first is outvoted
  expect(ask(r(1000), r(9999), r(1002))).toEqual([1000, 1000]);
  expect(ask(r(9999), r(9999), r(1002))).toEqual([9999, 9999]); // two are enough
  expect(ask(r(1000), r(2000), r(3000))).toBe(null);
  expect(ask(r(1069), r(1000), r(5000))).toEqual([1069, 1069]); // 6.90% apart still agree
  expect(ask(r(1070), r(1000), r(5000))).toBe(null);
  expect(ask(r(1000, 600), r(1000), r(5000))).toEqual([1000, 1000]);
  expect(ask(r(1000, 601), r(1000), r(5000))).toBe(null);
});
test("and it loses in the same stories as that contract did on Blend's own pool code", () => {
  const { runs } = JSON.parse(read("eval/compare/three.json").toString()),
    s = saved("USTRY");
  const lost = (story: string) =>
    runs.find((r: any) => r.design === "majority feed" && r.story === story).bad_debt_usd.attacker > 0;
  const pays = (liars: number) =>
    lent(setup("three", 95), base, s, LEAD, liars, (i) => (i === LEAD ? s.price[i]! * 100n : undefined)) > 100;
  expect([pays(1), pays(2)]).toEqual([lost("February, one source"), lost("February, both sources")]);
  expect(pays(2)).toBe(true);
});

// Prices that stand still: what each way to read them comes to can be worked out by hand.
const flat = (n = 400): Series => ({
  ts: Array.from({ length: n }, (_, i) => 300_000 + 300 * i),
  closed: Array.from({ length: n }, (_, i) => 300_020 + 300 * i),
  price: Array(n).fill(10n ** 14n),
});
test("prices that stand still: the shortest lie at each setup", () => {
  const at = (kind: Kind, liars: number, factor = 100) => {
    const x = shortest(setup(kind), base, flat(), LEAD, liars, factor);
    return x && [x.rounds, Math.round(x.per100)];
  };
  // 90% x 95% x 100 times the price
  expect(["one", "jump", "three", "lock", "lock2"].map((k) => [at(k as Kind, 1), at(k as Kind, 3)])).toEqual([
    [
      [1, 8550],
      [1, 8550],
    ],
    [
      [2, 8550],
      [2, 8550],
    ],
    [null, [1, 8550]],
    [null, [21, 8550]],
    [null, [21, 8550]],
  ]);
  // Two that lie together are as good as three.
  expect([at("three", 2), at("lock2", 2)]).toEqual([
    [1, 8550],
    [21, 8550],
  ]);
  // At these factors a price 10% too high doesn't pay, one 20% too high does.
  expect([at("one", 1, 1.1), at("one", 1, 1.2)]).toEqual([null, [1, 103]]);
});
test("a wide limit lets a lie through that stays inside it", () => {
  // At 90% a price 17% too high pays. The lock allows its second source to differ by 19.8% at a limit of 25%.
  const at = (kind: Kind, limit: number, factor: number) =>
    shortest(setup(kind, 90, limit), base, flat(), LEAD, 1, factor)?.rounds ?? null;
  expect([
    at("three", 6.9, 1.19),
    at("three", 20, 1.19),
    at("lock", 7.5, 1.19),
    at("lock", 25, 1.19),
    at("jump", 20, 1.19),
  ]).toEqual([null, 1, null, 21, 1]);
});
test("a gap of 100 minutes: who still lends, and when the lock lends again", () => {
  const s = flat(700);
  for (let i = 260; i < 280; i++) s.price[i] = null;
  const ok = (kind: Kind, i: number) => lends(setup(kind), base, s, null, i, [80])[0];
  // The last price is from round 259. Every round closes 20 seconds after its time.
  expect([
    ok("one", 279),
    ok("jump", 261),
    ok("jump", 262),
    ok("three", 260),
    ok("three", 261),
    ok("lock", 260),
    ok("lock", 261),
  ]).toEqual([true, true, false, true, false, true, false]);
  // The lock wants 18 earlier prices, none older than 100 minutes.
  expect([ok("one", 280), ok("three", 280), ok("lock", 280), ok("lock", 297), ok("lock", 298)]).toEqual([
    true,
    true,
    false,
    false,
    true,
  ]);
});

test("the files of the page hold the last 90 days of the recorded prices, and fit into 400 KB", () => {
  data.assets.forEach((a, k) => {
    const s = saved(a.name),
      n = s.ts.length;
    expect(n).toBe(data.days * 288 + LEAD);
    expect([s.ts, s.closed, s.price]).toEqual([all[k].ts.slice(-n), all[k].closed.slice(-n), all[k].price.slice(-n)]);
  });
  const [a, b] = data.assets.map((x) => x.bytes).sort((x, y) => y - x);
  expect(data.rounds.bytes + a + b).toBeLessThan(400_000);
}, 60_000);

test("the big count on the page is that of eval/big-tests/methods.json, at the sizes that both have", () => {
  const methods = JSON.parse(read("eval/big-tests/methods.json").toString()),
    pct = (x: { refused: number; loans: number }) => `${Math.round((1000 * x.refused) / x.loans) / 10}%`;
  const said = JSON.stringify(methods),
    of = (size: number) => data.big.loans.find((l) => l.size === size)!;
  expect(data.big.loans.map((l) => l.all.loans)).toEqual([8_623_570, 8_623_570, 8_623_570, 8_623_570]);
  for (const size of [80, 100]) expect(said).toContain(`"${pct(of(size).all)}"`);
  // The tokens offered here are the calmer ones, so their numbers have to be lower.
  for (const l of data.big.loans) expect(l.here.refused / l.here.loans).toBeLessThan(l.all.refused / l.all.loans);
});

test("a whole run: what the page shows for its first example", () => {
  const a = play(setup("one"), base, saved("PYUSD"), null);
  expect(a.honest.moments).toBe(25_920);
  expect([a.one.at(-1)!.rounds, a.one.at(-1)!.per100, a.honest.refused]).toEqual([1, 8550, [0, 0, 0, 0]]);
}, 60_000);

test("every settings file is one that the pool test takes", async () => {
  const lib = new URL("scripts/pool-test-lib.ts", root),
    files = data.assets.flatMap((a, i) =>
      (Object.keys(LIMITS) as Kind[]).map((k) => settingsFile(setup(k), a, i % 2 ? data.assets[i - 1] : null)),
    );
  expect(files.every((f) => f.test.feed && f.assets.length === 2)).toBe(true);
  // The pool test is on its own branch until both are merged.
  if (!existsSync(lib)) return;
  const { readSettings, simulate, judge } = await import(/* @vite-ignore */ lib.href);
  const kinds = Object.keys(LIMITS);
  for (const [i, f] of files.entries()) {
    const p = readSettings(JSON.stringify(f, null, 2)),
      kind = kinds[i % kinds.length];
    expect(p.notes).toEqual([]);
    // The check for pull requests: only what gives way to one lying source fails. The lock is judged where somebody chose it.
    expect(
      judge(p, simulate(p)).every((j: { ok: boolean }) => j.ok),
      `${f.pool.name}, ${kind}`,
    ).toBe(kind !== "one" && kind !== "jump");
  }
});
