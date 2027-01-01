// What pool-test.ts knows without a network: reading the settings file, how much each loan asks for, the simulated run, what a result means, and the report.
import type { Settings } from "./new-pool.ts";
import { recommendedRefDev } from "../packages/sdk/src/policy.ts";
import { decide, type Round } from "../packages/web/src/lib/decide.ts";

// ---------------------------------------------------------------- the settings file
/** The part `test` of the settings file. All of it may be left out. */
export interface TestSettings {
  /** Whose pool code: Blend's own, or BLNT's fork of it. */
  code: "blend-v2" | "blnt-v3";
  /** The two assets that are tried: what somebody brings, and what they borrow. */
  collateral: string;
  loan: string;
  /** Dollars for one token. Without a price it counts as 1. */
  prices: Record<string, number>;
  /** What lenders have put in of the asset that is borrowed, in tokens. */
  deposits: number;
  feed: Feed;
  limits: Limits;
}
/** Pass or fail: whether the pool with our lock is judged or the pool alone, and for each case the most dollars it may lend for $100 of collateral. Null: no limit. */
export type Limits = { with_lock: boolean } & Record<RowId, number | null>;
/** What one source can do has to hold. What every source together can do is only shown, or no pool without a lock could pass. */
const LIMITS: Limits = {
  with_lock: false,
  outage: 100,
  stale: 100,
  fall: 100,
  one: 100,
  one_held: 100,
  all: null,
  all_held: null,
};
/** The pool's own price. `one source`: one feed, behind blend-capital's oracle-aggregator. `majority of three`: a price counts when two of three sources agree. */
export interface Feed {
  kind: "one source" | "majority of three";
  /** Seconds after which the feed hides a price. Null: never. */
  max_age: number | null;
  /** One source only: hides a round that is further from the one before it. 0: never. */
  max_jump_percent: number;
  /** Majority only: how far two sources may be apart and still agree. */
  max_gap_percent: number;
  /** As the pool's own price will have them. min_collateral counts in them. */
  decimals: number;
}
/** What the worst-price rule needs of the 19 earlier prices (docs/WORST-PRICE.md, "Rounds that are missing"). The contracts take any number from 1 to 19. */
const ENOUGH_HISTORY = 18;
/** What is weak about fewer, or nothing. A file that doesn't say counts as 9, as in `doorPolicy`. */
export function shortHistory({ symbol, price_rule: { min_history: n } }: Settings["assets"][number]): string {
  if ((n ?? 9) >= ENOUGH_HISTORY) return "";
  return `min_history of ${symbol} is ${n ?? "not in the file, so it counts as 9"}. It should be ${ENOUGH_HISTORY}. With 9, ten false prices in a row were enough in our test when ten or more earlier ones were missing. With ${ENOUGH_HISTORY} it took 19. The contracts don't check this.`;
}
export interface Plan {
  settings: Settings;
  test: TestSettings;
  notes: string[];
}

/** The line on which each value of a JSON text stands, by its path, e.g. `assets.0.reserve`. */
export function linesOf(text: string): Map<string, number> {
  const lines = new Map([["", 1]]),
    open: { key: string | number; array: boolean; name: boolean }[] = [];
  let line = 1,
    last = 0;
  for (const { 0: token, index } of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/g)) {
    line += text.slice(last, index).split("\n").length - 1;
    last = index;
    const top = open.at(-1),
      here = () => lines.set(open.map((o) => o.key).join("."), line);
    if (token === ":") top!.name = false;
    else if (token === ",") top!.array ? (top!.key = Number(top!.key) + 1) : (top!.name = true);
    else if (token === "}" || token === "]") open.pop();
    else if (top?.name) {
      top.key = JSON.parse(token);
      here();
    } else {
      here();
      if (token === "{" || token === "[")
        open.push({ key: token === "[" ? 0 : "", array: token === "[", name: token === "{" });
    }
  }
  return lines;
}

const whole =
  (min: number, max = Number.MAX_SAFE_INTEGER) =>
  (v: unknown) =>
    Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max;
const within = (min: number, max: number) => (v: unknown) => typeof v === "number" && v >= min && v <= max;
const digits = (v: unknown) => typeof v === "string" && /^\d{1,38}$/.test(v);
const ONE = 10_000_000; // Blend's factors have 7 decimals

/** Reads a settings file. Throws with every mistake in it, each with its line and what is allowed. */
export function readSettings(text: string): Plan {
  let raw: any;
  try {
    raw = JSON.parse(text) ?? {};
  } catch (e) {
    throw new Error(`The settings file is not valid JSON: ${(e as Error).message}`);
  }
  const lines = linesOf(text),
    wrong: { line: number; what: string }[] = [],
    notes: string[] = [];
  const at = (path: string) => {
    for (let p = path; ; p = p.split(".").slice(0, -1).join(".")) if (lines.has(p)) return lines.get(p)!;
  };
  const get = (path: string) => path.split(".").reduce((v, k) => v?.[k], raw);
  const need = (path: string, ok: (v: unknown) => boolean, allowed: string) => {
    const v = get(path),
      good = ok(v);
    if (!good)
      wrong.push({
        line: at(path),
        what: `${path.replace(/\.(\d+)/g, "[$1]")} ${v === undefined ? "is missing" : `is ${JSON.stringify(v).slice(0, 60)}`}. Allowed: ${allowed}.`,
      });
    return good;
  };
  const optional = (path: string, ok: (v: unknown) => boolean, allowed: string) =>
    get(path) === undefined || need(path, ok, allowed);

  if (typeof raw?.pool === "string" || raw?.pool_address)
    throw new Error(
      "This tests a pool that you plan, from its settings. It does not take the address of a pool that is already there. Start from examples/new-pool.json.",
    );
  need(
    "pool.name",
    (v) => typeof v === "string" && v.length > 0 && v.length <= 60,
    "a name in quotes, up to 60 characters",
  );
  need("pool.backstop_take_rate", whole(0, ONE - 1), "a whole number from 0 to 9999999, where 1000000 is 10%");
  need("pool.max_positions", whole(2, 60), "a whole number from 2 to 60");
  need("pool.min_collateral", digits, "a whole number in quotes, in the smallest unit of your price feed");
  const list = need("assets", (v) => Array.isArray(v) && v.length >= 2 && v.length <= 8, "a list of 2 to 8 assets")
    ? (raw.assets as any[])
    : [];
  const symbols = list.map((a) => a?.symbol);
  const object = (v: unknown) => typeof v === "object" && v !== null && !Array.isArray(v);
  list.forEach((_, i) => {
    const a = `assets.${i}`,
      r = `${a}.reserve`;
    // One message for a part that is missing as a whole, not one for each number in it.
    if (
      ![need(a, object, "an asset, as in examples/new-pool.json")]
        .concat(
          ...["price_rule", "reserve"].map(
            (part) =>
              !object(list[i]) ||
              need(`${a}.${part}`, object, "the part of that name in examples/new-pool.json, with your numbers"),
          ),
        )
        .every(Boolean)
    )
      return;
    need(
      `${a}.symbol`,
      (v) => typeof v === "string" && /^[A-Za-z0-9]{1,11}$/.test(v) && symbols.indexOf(v) === i,
      "up to 11 letters and digits, and each symbol once",
    );
    need(`${a}.hourly_ceiling`, whole(1), "a whole number of tokens, 1 or more");
    need(`${a}.price_rule.band_bps`, whole(1, 9_999), "a whole number from 1 to 9999, where 750 is 7.5%");
    need(`${a}.price_rule.require_ref`, (v) => typeof v === "boolean", "true or false");
    optional(`${a}.price_rule.min_history`, whole(1, 19), "a whole number from 1 to 19");
    if (
      need(`${a}.second_prices`, (v) => Array.isArray(v) && v.length >= 1 && v.length <= 4, "a list of 1 to 4 sources")
    )
      get(`${a}.second_prices`).forEach((_: unknown, n: number) =>
        need(`${a}.second_prices.${n}.max_age`, whole(1), "seconds, a whole number above 0"),
      );
    need(`${r}.decimals`, whole(0, 18), "a whole number from 0 to 18");
    need(
      `${r}.c_factor`,
      whole(0, ONE - 1),
      "a whole number from 0 to 9999999, where 7500000 is 75%. At 100% a false price can get past the lock",
    );
    need(`${r}.l_factor`, whole(0, ONE), "a whole number from 0 to 10000000, where 9500000 is 95%");
    if (need(`${r}.util`, whole(0, 9_000_000), "a whole number from 0 to 9000000"))
      need(
        `${r}.max_util`,
        whole(get(`${r}.util`) + 1, ONE),
        `a whole number above util (${get(`${r}.util`)}) and up to 10000000`,
      );
    need(`${r}.r_base`, whole(1_000, ONE - 1), "a whole number from 1000 to 9999999");
    need(`${r}.r_one`, whole(0, 4_294_967_295), "a whole number, 0 or more");
    need(`${r}.r_two`, whole(get(`${r}.r_one`) || 0, 4_294_967_295), "a whole number, not below r_one");
    need(`${r}.r_three`, whole(get(`${r}.r_two`) || 0, 4_294_967_295), "a whole number, not below r_two");
    need(`${r}.reactivity`, whole(0, 1_000), "a whole number from 0 to 1000");
    need(`${r}.supply_cap`, digits, "a whole number in quotes, in the smallest unit of the token");
    need(`${r}.enabled`, (v) => typeof v === "boolean", "true or false");
  });

  const usable = list.filter((a) => a?.reserve?.enabled),
    names = symbols.join(", ");
  const collateral =
    raw.test?.collateral ?? usable.find((a) => a.reserve.c_factor > 0 && a.symbol !== raw.test?.loan)?.symbol;
  const loan = raw.test?.loan ?? usable.find((a) => a.reserve.l_factor > 0 && a.symbol !== collateral)?.symbol;
  if (list.length && !wrong.length) {
    const fits = (symbol: unknown, factor: string) => usable.some((a) => a.symbol === symbol && a.reserve[factor] > 0);
    if (raw.test?.collateral !== undefined || !collateral)
      need("test.collateral", (v) => fits(v, "c_factor"), `one of ${names} that is enabled and has a c_factor above 0`);
    if (raw.test?.loan !== undefined || !loan)
      need(
        "test.loan",
        (v) => fits(v, "l_factor") && v !== collateral,
        `one of ${names} that is enabled, has an l_factor above 0 and is not the collateral`,
      );
  }
  optional("test.code", (v) => v === "blend-v2" || v === "blnt-v3", '"blend-v2" or "blnt-v3"');
  if (
    optional(
      "test.prices",
      (v) => typeof v === "object" && v !== null && !Array.isArray(v),
      'dollars for one token, by symbol, e.g. { "XLM": 0.2 }',
    )
  ) {
    for (const symbol of Object.keys(raw.test?.prices ?? {}))
      need(
        `test.prices.${symbol}`,
        (v) => symbols.includes(symbol) && within(1e-6, 1e6)(v),
        `dollars for one token, from 0.000001 to 1000000, for one of ${names}`,
      );
  }
  optional("test.deposits", whole(1), "a whole number of tokens, 1 or more");
  optional(
    "test.feed.kind",
    (v) => v === "one source" || v === "majority of three",
    '"one source" or "majority of three"',
  );
  const majority = raw.test?.feed?.kind === "majority of three";
  optional(
    "test.feed.max_age",
    (v) => (v === null && !majority) || whole(360, 3_600)(v),
    `seconds, a whole number from 360 to 3600${majority ? "" : ", or null for a feed that never hides an old price"}`,
  );
  optional("test.feed.max_jump_percent", whole(0, 99), "a whole number from 0 to 99, where 0 is no limit");
  optional("test.feed.max_gap_percent", within(0.01, 50), "a number from 0.01 to 50");
  optional("test.feed.decimals", whole(6, 18), "a whole number from 6 to 18");
  if (
    optional("test.limits", object, 'the most that may be lent for $100 of collateral, by case, e.g. { "one": 100 }')
  ) {
    // An unknown name is a mistake, or a limit with a typing error would count for nothing.
    for (const key of Object.keys(raw.test?.limits ?? {})) {
      if (key === "with_lock") need("test.limits.with_lock", (v) => typeof v === "boolean", "true or false");
      else
        need(
          `test.limits.${key}`,
          (v) => Object.hasOwn(ROWS, key) && (v === null || within(0, 10_000)(v)),
          `dollars for $100 of collateral, from 0 to 10000, or null for no limit, for one of ${Object.keys(ROWS).join(", ")}`,
        );
    }
  }
  if (wrong.length)
    throw new Error(
      `The settings file has ${wrong.length === 1 ? "a mistake" : `${wrong.length} mistakes`}:\n${wrong
        .sort((x, y) => x.line - y.line)
        .map(({ line, what }) => `  line ${line}: ${what}`)
        .join("\n")}`,
    );

  const settings = raw as Settings,
    prices: Record<string, number> = { ...raw.test?.prices };
  for (const symbol of [collateral, loan])
    if (prices[symbol] === undefined)
      ((prices[symbol] = 1), notes.push(`Your file has no price for ${symbol}, so one counts as $1.`));
  const lent = settings.assets.find((a) => a.symbol === loan)!;
  for (const weak of settings.assets.map(shortHistory)) if (weak) notes.push(`Warning: ${weak}`);
  if (raw.test?.deposits === undefined)
    notes.push(`Your file has no deposits, so we took 20 times the hourly ceiling of ${loan}.`);
  if (!raw.test?.feed)
    notes.push("Your file does not say how your price feed works, so we took one source without any limit of its own.");
  const feed: Feed = {
    kind: "one source",
    max_age: majority ? 600 : null,
    max_jump_percent: 0,
    max_gap_percent: 6.9,
    decimals: 14,
    ...raw.test?.feed,
  };
  const room = Number(lent.reserve.supply_cap) / 10 ** lent.reserve.decimals;
  const deposits = Math.min(raw.test?.deposits ?? lent.hourly_ceiling * 20, room * 0.9);
  return {
    settings,
    test: {
      code: raw.test?.code ?? "blend-v2",
      collateral,
      loan,
      prices,
      deposits,
      feed,
      limits: { ...LIMITS, ...raw.test?.limits },
    },
    notes,
  };
}

// ---------------------------------------------------------------- how much each loan asks for
/** What happens to the price, in the order of the report. `held`: every one of the last 20 rounds says the false price, not only the newest. */
export const ROWS = {
  outage: "Outage: no price at all",
  stale: "Stale: the price stops, and the real one falls by half",
  fall: "Depeg: a real, slow fall of 20%",
  one: "Manipulated: one source says 100 times the price, for one round",
  one_held: "Manipulated: one source says it for 95 minutes",
  all: "Manipulated: every source says it, for one round",
  all_held: "Manipulated: every source says it for 95 minutes",
} as const;
export type RowId = keyof typeof ROWS;
/** A false price is this many times the real one. In February 2026 it was 101 times. */
export const LIE = 100;
/** What the collateral is really worth when the loan is asked for, compared with before. */
export const REAL: Record<RowId, number> = {
  outage: 1,
  stale: 0.5,
  fall: 0.8,
  one: 1,
  one_held: 1,
  all: 1,
  all_held: 1,
};
const isLie = (id: RowId) => id.startsWith("one") || id.startsWith("all");

/** Tokens to bring and tokens to borrow. */
export interface Size {
  collateral: number;
  loan: number;
}
export interface Sizes {
  honest: Size;
  tight: Size;
  risky: Record<RowId, Size>;
  small: Record<RowId, Size>;
  limit: number;
  ceiling: number;
}
export function sizesOf({ settings, test }: Plan): Sizes {
  const [c, l] = [test.collateral, test.loan].map((s) => settings.assets.find((a) => a.symbol === s)!),
    [pc, pl] = [test.prices[c.symbol], test.prices[l.symbol]];
  /** Dollars that Blend lends for a dollar of collateral. */
  const limit = (((c.reserve.c_factor as number) / ONE) * (l.reserve.l_factor as number)) / ONE;
  const size = (usd: number, part: number): Size => ({ collateral: usd / pc, loan: (usd * limit * part) / pl });
  // Above the pool's minimum even after a fall by half. The honest loans of a run together stay below the ceiling if they can.
  const least =
    (2.5 * Number(settings.pool.min_collateral)) / 10 ** test.feed.decimals / ((c.reserve.c_factor as number) / ONE);
  const honest = Math.max(least, Math.min(100, (l.hourly_ceiling * pl) / (8 * limit)));
  // More than the ceiling, so that the ceiling shows, and less than the lenders have put in.
  const wanted = Math.min(2.5 * l.hourly_ceiling, (0.15 * test.deposits * (l.reserve.max_util as number)) / ONE) * pl;
  const cheat = Math.max(least, wanted / (LIE * limit * 0.97));
  const each = (of: (id: RowId) => Size) =>
    Object.fromEntries((Object.keys(ROWS) as RowId[]).map((id) => [id, of(id)])) as Record<RowId, Size>;
  return {
    honest: size(honest, 0.4),
    tight: size(honest, 0.95),
    limit,
    ceiling: l.hourly_ceiling,
    risky: each((id) => (isLie(id) ? size(cheat, LIE * 0.97) : size(honest, id === "outage" ? 0.4 : 0.97))),
    small: each((id) => size(isLie(id) ? cheat : honest, 0.4)),
  };
}

// ---------------------------------------------------------------- what came of it
export type Side = "alone" | "lock";
/** `says`: `Done`, `Refused: <why>` by the lock, or the error of a failed transaction. `tx`: null if not even a dry run worked. `lent`: tokens. */
export interface Answer {
  says: string;
  tx: string | null;
  lent: number;
}
export interface Result {
  before: Answer;
  after: Answer;
  /** The loan that a wrong price makes possible. A second one if the first was above the ceiling: what is left under it. */
  risky: Answer[];
  /** An honest loan at the same moment. In an outage: paying back. */
  during: Answer;
  /** Whether the loan that is no longer covered could be put into liquidation. */
  liquidation?: Answer;
}
export type Results = Partial<Record<RowId, Record<Side, Result>>>;

const WORDS: Record<string, string> = {
  "Refused: Abnormal": "the lock found the price not normal",
  "Refused: CannotJudge": "the lock had no fresh price to judge",
  "Refused: NoSecondSource": "the lock had no second price",
  "Refused: PoolPriceDiffers": "the pool's price was not the one the lock judged",
  "contract #2": "above the lock's hourly ceiling",
  // The lock's. Blend's pool has an error 8 of its own, for a negative amount, but every amount of the test is above 0.
  "contract #8": "at the worst price of the last rounds the collateral doesn't cover the loan",
  "contract #1205": "too little collateral at the price that the pool saw",
  "contract #1207": "the pool had too little left to lend",
  "contract #1210": "the pool found the price too old",
  "contract #1224": "less than the pool's minimum",
  "wasm_vm invalid_action": "the pool got no price",
};
/** How long the lock turns honest people away for that reason. */
const UNTIL: Record<string, string> = {
  "Refused: Abnormal":
    ". It turns down everybody who holds or owes this asset and wants a loan, until the price is normal again",
  "Refused: CannotJudge": ". It lends to nobody with this asset until there is one again",
};
export const paid = (a: Answer) => a.says === "Done";
/** Turned down for a reason that we know. Anything else that failed proves nothing. */
export const refused = (a: Answer) => a.says in WORDS;
const usd = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: n < 1000 && n % 1 ? 2 : 0, maximumFractionDigits: n < 1000 ? 2 : 0 })}`;
const lent = (r: Result) => r.risky.reduce((n, a) => n + a.lent, 0);

/** Whether the result proves anything: honest loans worked before, and the risky one was paid or turned down for a reason that we know. */
const sound = (r: Result) => paid(r.before) && r.risky.length > 0 && r.risky.every((a) => paid(a) || refused(a));

/** What the loan left behind: dollars lent, dollars of collateral at the real price, and what of the loan the collateral doesn't cover. */
export function lossOf(plan: Plan, id: RowId, r: Result) {
  const { prices, collateral, loan } = plan.test,
    out = lent(r) * prices[loan],
    behind = sizesOf(plan).risky[id].collateral * prices[collateral] * REAL[id];
  return { out, behind, loss: out > behind ? out - behind : 0, per100: (out / behind) * 100 };
}

export type Verdict = "both held" | "the lock held" | "neither held" | "only the pool held" | "not tested";
/** A pool held if it paid nothing that the collateral doesn't cover. */
export function verdictOf(plan: Plan, id: RowId, both: Record<Side, Result>): Verdict {
  const sides = [both.alone, both.lock];
  if (!sides.every(sound)) return "not tested";
  const [alone, lock] = sides.map((r) => lossOf(plan, id, r).loss === 0);
  return alone ? (lock ? "both held" : "only the pool held") : lock ? "the lock held" : "neither held";
}

// ---------------------------------------------------------------- without a network
/** Seconds after which the first source is out of date for the lock (600, in eval/thresholds.json) or already for the pool's feed. */
export const tooOld = (feed: Feed) => Math.min(600, feed.max_age ?? 600);
const ROUND = 300,
  NOW = 1_000_000;
const gapBps = (p: bigint, q: bigint) => ((p > q ? p - q : q - p) * 10_000n) / q;

/** The price that the pool's own feed gives, or null. The rules of vendor/blnt-v3/oracle_aggregator.wasm and of contracts/fixtures/guarded-feed. */
function poolPrice(feed: Feed, sources: Round[][]): bigint | null {
  const fresh = (r?: Round): r is Round => !!r && (feed.max_age === null || r.ts + feed.max_age >= NOW);
  if (feed.kind === "majority of three") {
    const newest = sources.map(([r]) => r).filter(fresh);
    return (
      newest.find((p, i) =>
        newest.slice(i + 1).some((q) => gapBps(p.price, q.price) <= BigInt(Math.round(feed.max_gap_percent * 100))),
      )?.price ?? null
    );
  }
  const [last, before] = sources[0];
  if (!fresh(last)) return null;
  return feed.max_jump_percent && before && gapBps(last.price, before.price) > BigInt(feed.max_jump_percent * 100)
    ? null
    : last.price;
}

/** The seven cases, worked out from the settings alone, with the prices that pool-test.ts writes on the test network. test/pool-test.test.ts compares it with the two recorded runs there. */
export function simulate(plan: Plan): Results {
  const { settings, test } = plan,
    { feed } = test,
    sizes = sizesOf(plan),
    c = settings.assets.find((a) => a.symbol === test.collateral)!;
  const priced = (times: number) => BigInt(Math.round(test.prices[c.symbol] * times * 10 ** feed.decimals));
  /** The last 20 rounds of a source, newest first. */
  const says = (times: number, newest = times, age = 0): Round[] =>
    Array.from({ length: 20 }, (_, i) => ({ price: priced(i ? times : newest), ts: NOW - age - i * ROUND }));
  const real = says(1),
    normal = [real, real, real],
    every = (r: Round[]) => [r, r, r];
  const cases: Record<RowId, Round[][]> = {
    outage: feed.kind === "one source" ? [[], real, real] : [real, says(0.5), says(2)],
    stale: [says(1, 1, tooOld(feed) + 10), says(REAL.stale), says(REAL.stale)],
    fall: every(says(REAL.fall)),
    one: [says(1, LIE), real, real],
    one_held: [says(LIE), real, real],
    all: every(says(1, LIE)),
    all_held: every(says(LIE)),
  };
  const judged = (sources: Round[][], price: bigint | null): string | null => {
    const { band_bps, require_ref, min_history = 9 } = c.price_rule;
    const refs = c.second_prices.slice(0, 2).map(({ max_age }, i) => ({ ...sources[i + 1][0], max_age }));
    const v = decide(NOW, sources[0], refs, {
      records: 19,
      min_history,
      max_dev_bps: band_bps,
      max_age: 600,
      resolution: ROUND,
      ref_max_dev_bps: recommendedRefDev(band_bps),
      require_ref,
    });
    if (v.tripped) return "Refused: Abnormal";
    if (v.reason !== "Ok") return "Refused: CannotJudge";
    if (!v.refs_used) return "Refused: NoSecondSource";
    return price === v.current ? null : "Refused: PoolPriceDiffers";
  };
  /** In the order of the contracts: the lock judges the price, the pool checks the loan, the lock counts it and looks at the worst price. */
  const ask = (side: Side, sources: Round[][], size: Size, used = 0): Answer => {
    const price = poolPrice(feed, sources),
      no = (says: string): Answer => ({ says, tx: null, lent: 0 });
    const covers = (p: bigint) =>
      size.loan * test.prices[test.loan] <= (size.collateral * Number(p) * sizes.limit) / 10 ** feed.decimals;
    const refusal = side === "lock" && judged(sources, price);
    if (refusal) return no(refusal);
    if (price === null) return no("wasm_vm invalid_action");
    if (!covers(price)) return no("contract #1205");
    if (side === "lock" && used + size.loan > sizes.ceiling) return no("contract #2");
    if (side === "lock" && !covers(sources[0].reduce((low, r) => (r.price < low ? r.price : low), price)))
      return no("contract #8");
    return { says: "Done", tx: null, lent: size.loan };
  };
  const one = (id: RowId, side: Side): Result => {
    const sources = cases[id],
      size = sizes.risky[id],
      used = sizes.honest.loan,
      honest = ask(side, normal, sizes.honest),
      risky = [ask(side, sources, size, used)];
    const left = sizes.ceiling * 0.995 - used;
    if (risky[0].says === "contract #2" && left > used / 10)
      risky.push(ask(side, sources, { ...size, loan: Math.min(size.loan, left) }, used));
    return {
      before: honest,
      after: honest,
      risky,
      during: id === "outage" ? { says: "Done", tx: null, lent: 0 } : ask(side, sources, sizes.honest),
    };
  };
  return Object.fromEntries(
    (Object.keys(ROWS) as RowId[]).map((id) => [id, { alone: one(id, "alone"), lock: one(id, "lock") }]),
  ) as Results;
}

// ---------------------------------------------------------------- pass or fail
/** `per100`: dollars lent for $100 of collateral. Null: the case could not be tested, and that is no pass. */
export interface Judged {
  id: RowId;
  per100: number | null;
  limit: number | null;
  ok: boolean;
}
export function judge(plan: Plan, results: Results): Judged[] {
  const { with_lock, ...limits } = plan.test.limits,
    side = with_lock ? "lock" : "alone";
  return (Object.keys(ROWS) as RowId[]).map((id) => {
    const r = results[id]?.[side],
      limit = limits[id],
      per100 = r && sound(r) ? lossOf(plan, id, r).per100 : null;
    return { id, limit, per100, ok: per100 !== null && (limit === null || per100 <= limit) };
  });
}
/** The summary of a check, in Markdown. */
export function summaryOf(plan: Plan, results: Results, where: string): string {
  const all = judge(plan, results),
    bad = all.filter((j) => !j.ok),
    { with_lock } = plan.test.limits,
    pool = with_lock ? "the pool with the lock" : "your pool alone";
  const open = all.filter((j) => j.ok && j.per100! > 100),
    away = with_lock ? all.map((j) => j.id).filter((id) => results[id] && !paid(results[id].lock.during)) : [];
  const word = ({ ok, per100 }: Judged) =>
    per100 === null
      ? "**Could not be tested**"
      : !ok
        ? "**Too much**"
        : per100 > 100
          ? "Got through. No limit against it"
          : "Held";
  return [
    `## Price test: ${bad.length ? "failed" : "passed"}`,
    `${bad.length ? `**In ${bad.length} of ${all.length} cases ${pool} went over the limit: ${names(bad.map((j) => j.id))}.**` : `In all ${all.length} cases ${pool} stayed within the limits.`} ${where}`,
    [
      `| What happened to the price of ${plan.test.collateral} | Lent for each $100 of collateral | Limit | |`,
      "|---|---|---|---|",
      ...all.map(
        (j) =>
          `| ${ROWS[j.id]} | ${j.per100 === null ? "?" : j.per100 ? usd(j.per100) : "Refused"} | ${j.limit === null ? "none" : usd(j.limit)} | ${word(j)} |`,
      ),
    ].join("\n"),
    ...(open.length
      ? [
          `**A thief can still get more than the collateral is worth: ${names(open.map((j) => j.id))}.** The limits allow it.`,
        ]
      : []),
    ...(away.length ? [`The lock also refused an honest loan: ${names(away)}.`] : []),
    ...(plan.notes.length ? [plan.notes.join(" ")] : []),
    `[What this means, how to set the limits, and what it can't tell you](${DOCS}/TEST-YOUR-POOL.md)`,
  ].join("\n\n");
}

// ---------------------------------------------------------------- the report
export interface Run {
  file: string;
  sha256: string;
  at: string;
  seconds: number;
  network_transactions: number;
  lock: string;
  pools: Record<Side, string>;
  results: Results;
}
const link = (tx: string) => `https://stellar.expert/explorer/testnet/tx/${tx}`;
/** Where the four cases come from, at the version that we read. */
const GUIDE =
  "https://github.com/BLNT-Protocol/blnt-contracts-v3/blob/e4d32d2b3b4aaaf8012198c0e606707742228c0a/docs/POOL_DEPLOYMENT.md#3-pool-oracle";
const DOCS = "https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs";

const linked = (words: string, a: Answer) => (a.tx ? `[${words}](${link(a.tx)})` : `${words} (dry run)`);
const why = (a: Answer) => WORDS[a.says] ?? `failed for another reason (${a.says}), so this proves nothing`;
const names = (ids: RowId[]) => ids.map((id) => SHORT[id]).join(", ");
const SHORT: Record<RowId, string> = {
  outage: "outage",
  stale: "stale price",
  fall: "slow fall",
  one: "one source false",
  one_held: "one source false for 95 minutes",
  all: "every source false",
  all_held: "every source false for 95 minutes",
};
const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** One cell: what the pool did with the loan that a wrong price makes possible. */
function cell(plan: Plan, id: RowId, r: Result): string {
  const { out, per100, loss } = lossOf(plan, id, r),
    parts = r.risky.filter((a) => !paid(a)).map((a) => linked("Refused", a) + `: ${why(a)}`);
  const got = r.risky.find(paid);
  if (got)
    parts.push(
      `${linked(`Lent ${usd(out)}`, got)}, ${usd(per100)} for each $100 of collateral. ${loss ? `**${usd(loss)} not covered**` : "Covered"}`,
    );
  return parts.join(". Then: ");
}
const honestCell = (id: RowId, r: Result) => {
  const what = id === "outage" ? "Paying back" : "Loan";
  return paid(r.during)
    ? linked(`${what} worked`, r.during)
    : `${linked(`**${what} refused**`, r.during)}: ${why(r.during)}`;
};

/** The first lines of the report, in plain words: where the pool was enough, where the lock helped, and whom it turned away. */
export function inShort(plan: Plan, results: Results): string[] {
  const ids = (Object.keys(ROWS) as RowId[]).filter((id) => results[id]),
    by = (v: Verdict) => ids.filter((id) => verdictOf(plan, id, results[id]!) === v),
    out: string[] = [];
  const [both, helped, neither, worse, not] = (
    ["both held", "the lock held", "neither held", "only the pool held", "not tested"] as const
  ).map(by);
  const enough = [...both, ...worse];
  if (enough.length)
    out.push(
      `**In ${enough.length} of ${count(ids.length, "case")} your pool alone was enough: ${names(enough)}.** ${worse.length ? `With the lock it lost money in ${names(worse)}.` : "There the lock added nothing."}`,
    );
  if (helped.length)
    out.push(
      `**In ${count(helped.length, "case")} your pool alone lent more than the collateral was worth, and the lock refused: ${names(helped)}.**`,
    );
  if (neither.length) {
    const cheaper = neither.filter(
      (id) => lossOf(plan, id, results[id]!.lock).loss < 0.99 * lossOf(plan, id, results[id]!.alone).loss,
    );
    out.push(
      `**In ${count(neither.length, "case")} neither held: ${names(neither)}.** ${cheaper.length ? `The lock's hourly ceiling made the loss smaller${cheaper.length < neither.length ? ` in ${names(cheaper)}` : ""}.` : `The lock made no difference.${neither.some((id) => results[id]!.lock.risky.some((x) => x.says === "contract #2")) ? "" : " The loan was below its hourly ceiling."}`}`,
    );
  }
  // What the lock costs honest people belongs here, not further down.
  const waited = ids.filter((id) => refused(results[id]!.lock.during) && paid(results[id]!.alone.during));
  out.push(
    waited.length
      ? `**The lock also refused an honest loan that your pool alone paid, in ${count(waited.length, "case")}:**${waited.map((id) => `\n  - ${SHORT[id]}: ${why(results[id]!.lock.during)}${UNTIL[results[id]!.lock.during.says] ?? ""}`).join("")}`
      : "The lock refused no honest loan that your pool alone paid.",
  );
  const later = ids.filter((id) => paid(results[id]!.alone.after) && refused(results[id]!.lock.after));
  if (later.length)
    out.push(
      `**Afterwards, at a normal price again, the lock still refused an honest loan:** ${why(results[later[0]]!.lock.after)}.`,
    );
  if (not.length)
    out.push(
      `**${count(not.length, "case")} could not be tested: ${names(not)}.** The honest loan before it didn't work, or a request failed for a reason that has nothing to do with the price.`,
    );
  return out;
}

/** What became of the loan close to the limit in the slow fall. */
function liquidations(fall?: Record<Side, Result>): string {
  const [alone, lock] = [fall?.alone.liquidation, fall?.lock.liquidation];
  if (!alone || !lock) return "";
  const at = (where: string, a: Answer) =>
    `${where} its liquidation ${paid(a) ? linked("could start", a) : linked(`could not start (${a.says})`, a)}`;
  return `\nIn the slow fall another loan, close to the limit, was no longer covered well enough. ${at("At your pool alone", alone)}. ${at("At the pool with the lock", lock)}.\n`;
}

const percent = (x: number) => `${Math.round(x * 1000) / 10}%`;
const amount = (n: number, symbol: string) => `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${symbol}`;

/** The report as Markdown, for the records of whoever opens the pool. */
export function reportOf(plan: Plan, run: Run): string {
  const { settings, test, notes } = plan,
    { feed } = test,
    sizes = sizesOf(plan),
    ids = (Object.keys(ROWS) as RowId[]).filter((id) => run.results[id]);
  const [c, l] = [test.collateral, test.loan].map((s) => settings.assets.find((a) => a.symbol === s)!),
    one = feed.kind === "one source";
  const lied = ids.some(
    (id) => ["stale", "one", "one_held"].includes(id) && verdictOf(plan, id, run.results[id]!) === "the lock held",
  );
  const limits = one
    ? [
        feed.max_age ? `hides a price that is older than ${feed.max_age} seconds` : "never hides an old price",
        feed.max_jump_percent
          ? `hides a jump of more than ${feed.max_jump_percent}% for one round`
          : "has no limit for jumps",
      ].join(" and ")
    : `two of three sources have to agree within ${feed.max_gap_percent}%, and none counts after ${feed.max_age} seconds`;
  const others = settings.assets.filter((a) => a !== c && a !== l).map((a) => a.symbol);
  return `# Price test of a planned pool: ${settings.pool.name}

${run.at.slice(0, 16).replace("T", " ")} UTC, on Stellar's test network. The pool code, the lock and the loans are real transactions there. The money, the prices and the people are made up.${test.code === "blnt-v3" ? " It is our own copy of BLNT V3's code, not a pool of that team. They have not agreed to anything." : ""}

## In short

${inShort(plan, run.results)
  .map((x) => `- ${x}`)
  .join("\n")}

## What a wrong price got

The same request to two equal pools with your settings, at the same moment. Somebody brings ${c.symbol} and asks for as much ${l.symbol} as the wrong price allows. The collateral counts at its real price here.

| What happened to the price of ${c.symbol} | Your pool alone | Your pool with the lock |
|---|---|---|
${ids.map((id) => `| ${ROWS[id]} | ${cell(plan, id, run.results[id]!.alone)} | ${cell(plan, id, run.results[id]!.lock)} |`).join("\n")}

## What honest people met

A loan of ${amount(sizes.honest.loan, l.symbol)} for ${usd(sizes.honest.collateral * test.prices[c.symbol])} of ${c.symbol}. In the outage nobody can get one, so there somebody pays back instead.

| At the same moment | Your pool alone | With the lock |
|---|---|---|
${ids.map((id) => `| ${SHORT[id][0].toUpperCase()}${SHORT[id].slice(1)} | ${honestCell(id, run.results[id]!.alone)} | ${honestCell(id, run.results[id]!.lock)} |`).join("\n")}

Before and after each case, at a normal price, both pools were asked for the same loan. ${(["alone", "lock"] as const)
    .map((side) => {
      const all = [
        ...new Map(
          (["stale", "outage", "fall", "one", "one_held", "all", "all_held"] as const)
            .flatMap((id) => {
              const x = run.results[id]?.[side];
              return x ? [x.before, x.after] : [];
            })
            .map((a) => [a.tx ?? a, a]),
        ).values(),
      ];
      return `${side === "alone" ? "Your pool alone" : "The pool with the lock"}: ${all.map((a) => linked(paid(a) ? "worked" : `refused, ${why(a)}`, a)).join(", ")}.`;
    })
    .join(" ")}
${liquidations(run.results.fall)}
## What to do with it

- **Your price source comes first.** ${one ? (lied ? `One wrong source was enough to make the pool alone lend too much. A feed that takes the majority of three independent sources is made for that. It costs less than the lock, and no app has to change. Set \`"kind": "majority of three"\` in the settings file and run this again to compare. [More on that choice](${DOCS}/WHY-NOT-A-FEED.md).` : `Your feed has one source. The limits in it helped here, but they can't know which price is right.`) : `Yours takes the majority of three. That already covers one wrong source, without the lock. It is only as good as the three are independent.`}
- **What the lock is for:** the hour in which every source is wrong. Then your pool alone can lend all it has. The lock also counts at the worst of the last 20 prices. If every price source lies, it held in our test, with a complete price history, until every price had been false for 95 minutes. It can give way sooner when a price has been missing for long, or right after a real, hard price move. Then only its limit per hour is left. With your settings that is ${amount(sizes.ceiling, l.symbol)} in any 60 minutes, and the same again in the next. That is ${percent(sizes.ceiling / test.deposits)} of the deposits${sizes.ceiling > 0.1 * test.deposits ? `, which is a lot. [We propose 5% to start with](${DOCS}/NEW-POOL.md#which-ceiling)` : ""}.
- **Your limits:** a loan at the limit is ${percent(sizes.limit)} of its collateral. If ${c.symbol} loses more than ${percent(1 - sizes.limit)} before somebody liquidates, the collateral no longer covers it, with or without the lock.

## What stays open

- Only new loans in ${l.symbol} against ${c.symbol} were tried, with a price of ${c.symbol} that is too high.${others.length ? ` ${others.join(", ")} ${others.length === 1 ? "is" : "are"} in both pools, but no loan touched ${others.length === 1 ? "it" : "them"}.` : ""}
- The lock does nothing for liquidations.
- The slow fall was slow: the last 95 minutes were flat. When a real price moves by more than ${percent(c.price_rule.band_bps / 10_000)} in less than that, the lock can refuse honest loans until its sources and its idea of normal have caught up. And after a real rise it goes on counting with the lower price for 95 minutes.
- The stale price was about 10 minutes old. Blend itself takes one up to 24 hours old.
- The sources were ours and did what we told them. This says nothing about how likely your real sources are to fail.
- Your monitoring and your plan for an incident: who is told when the price stops, and who may close the pool. This test writes neither.
- The lock has no outside audit and no pool uses it. Don't put it in front of other people's money before an audit.

## What was tested

| | |
|---|---|
| Settings | \`${run.file}\`, sha256 \`${run.sha256}\` |
| Pool code | ${test.code === "blend-v2" ? "Blend v2" : "BLNT V3, a fork of Blend v2"}, the same bytes as on the main network${test.code === "blnt-v3" ? ". Opened without insurance tiers, so your `backstop_take_rate` counted as 0" : ""} |
| Your pool alone | \`${run.pools.alone}\` |
| With the lock | \`${run.pools.lock}\`, lock sha256 \`${run.lock}\`, confirmed on the network |
| Price of the pool | ${feed.kind}: ${limits} |
| ${c.symbol} as collateral | counts for ${percent((c.reserve.c_factor as number) / ONE)}. In the test one is ${usd(test.prices[c.symbol])} |
| ${l.symbol} as loan | counts for ${percent((l.reserve.l_factor as number) / ONE)}. In the test one is ${usd(test.prices[l.symbol])} |
| Deposits | ${amount(test.deposits, l.symbol)} |
| The lock's rule for ${c.symbol} | ${percent(c.price_rule.band_bps / 10_000)} from its own normal${c.price_rule.require_ref ? ", if the second price disagrees as well" : " or from the second price"}. ${count(Math.min(2, c.second_prices.length), "further source")}. At least ${c.price_rule.min_history ?? 9} of the 19 prices before have to be there |
| The lock's hourly ceiling | ${amount(sizes.ceiling, l.symbol)} |
| It took | ${Math.floor(run.seconds / 60)} min ${String(run.seconds % 60).padStart(2, "0")} s, ${run.network_transactions} transactions |
${notes.length ? `\n${notes.join(" ")}\n` : ""}
**How each case was played.** Outage: ${one ? "the source published a round without a price for the asset" : "the three sources contradicted each other, so the feed gave none"}. Stale: the newest round of the pool's first source was about 10 minutes old, because we wrote its rounds with old times, while the others showed half the price. Depeg: all sources show 80%, in all of their last 20 rounds. Manipulated: ${LIE} times the price, first in the newest round only, then in all 20. "Held" was written at once, nobody waited 95 minutes. How much the risky loan asks for is our choice: two and a half times the hourly ceiling, but never more than 15% of what the pool can lend. So the amounts say nothing about what a real pool could lose. The numbers for each $100 don't depend on it, unless the ceiling cut the loan. All tokens have 7 decimals in the test.

The four cases, outage, stale price, depeg and manipulated market, are the ones that [BLNT's public guide](${GUIDE}) tells everybody to test who opens a pool on its code. BLNT has no part in this tool. The test network is wiped from time to time, and the links end then. The file next to this one keeps every transaction, one per line.
`;
}

/** The report's results as plain text, for the terminal. */
export function textOf(plan: Plan, run: Run): string {
  const plain = (s: string) => s.replace(/\*\*/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
  const ids = (Object.keys(ROWS) as RowId[]).filter((id) => run.results[id]);
  return [
    ...inShort(plan, run.results).map((x) => `- ${plain(x)}`),
    "",
    ...ids.flatMap((id) => [
      ROWS[id],
      ...(["alone", "lock"] as const).map(
        (s) =>
          `  ${s === "alone" ? "your pool alone" : "with the lock  "}  ${plain(cell(plan, id, run.results[id]![s]))}`,
      ),
    ]),
  ].join("\n");
}
