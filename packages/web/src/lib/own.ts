// "Open your own pool": a visitor's own Blend pool on the test network, with the lock as its admin, and everything they can do with it. Keys and progress stay in this browser.
import { Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { recommendedRefDev } from "../../../sdk/src/policy";
import ownJson from "../generated/own.json";
import { addr, blendRequests, exists, fund, movedTo, simulate, stellarAsset, u32 } from "./chain";
import { finish, going } from "./done";
import { answerOf, NOT_COVERED } from "./door";
import { know, Refused } from "./errors";
import { usd } from "./format";
import { hex, sleep } from "./helpers";
import {
  addressOf,
  Asset,
  bytes,
  call,
  type Call,
  classic,
  codeOf,
  Expired,
  find,
  type Landed,
  likeTiny,
  Operation,
  type Signed,
  struct,
  wouldReturn,
} from "./ownnet";

type Token = "XLM" | "USDC";
/** src/generated/own.json: what all visitors share (deployments/testnet-own.json), and the settings of examples/new-pool.json. */
export interface Shared {
  issuer: string;
  contracts: Record<"xlm" | "usdc" | "blnd" | "pool_factory" | "insurance_fund" | "insurance_shares", string>;
  insurance: { shares: string; needs: { sBLND: number; sUSDC: number } };
  pool: { name: string; backstop_take_rate: number; max_positions: number; min_collateral: string };
  policy: { records: number; max_age: number; min_hold_ledgers: number; normal_rounds: number };
  assets: Record<
    Token,
    {
      max_age: number;
      price_rule: { band_bps: number; require_ref: boolean; min_history?: number };
      hourly_ceiling: number;
      reserve: Record<string, number | string | boolean>;
    }
  >;
  code: Record<"pool" | "engine" | "feed" | "lock", string>;
}
export const shared = ownJson as unknown as Shared | null;

if (shared) know("token", shared.contracts.xlm, shared.contracts.usdc, shared.contracts.blnd);

// ---------------------------------------------------------------- what a visitor may set
export interface Settings {
  /** Pretend dollars that may leave in any hour. */ ceiling: number;
  /** How far a price may jump, in hundredths of a percent. The two sources may differ by a little less, `gap`. */ band: number;
}
export const CEILING = { min: 100, max: 10_000 },
  BANDS = [300, 750, 1500];
export const DEFAULTS: Settings = { ceiling: 5_000, band: 750 };
export const gap = (band: number) => recommendedRefDev(band);
export const ceilingOk = (n: number) => Number.isInteger(n) && n >= CEILING.min && n <= CEILING.max;

export const LEND = 10_000,
  HONEST = 100,
  LOOT = 8_000,
  SECURITY = 153,
  TRUE_PRICE = 1.057,
  FALSE_PRICE = 106.74;
const UNIT = 10_000_000n,
  units = (n: number) => BigInt(Math.round(n * 1e7));
/** The test feeds have 14 decimals. */
const feedPrice = (n: number) => BigInt(Math.round(n * 1000)) * 10n ** 11n;

// ---------------------------------------------------------------- the calls
const i128 = (n: bigint | number | string) => nativeToScVal(BigInt(n), { type: "i128" });
const u64 = (n: number) => nativeToScVal(n, { type: "u64" }),
  bool = xdr.ScVal.scvBool,
  vec = xdr.ScVal.scvVec,
  sym = xdr.ScVal.scvSymbol;
/** Where everything of one visitor is. */
export interface Places {
  owner: string;
  pool: string;
  lock: string;
  engine: string;
  feedA: string;
  feedB: string;
}
const tokenOf = (s: Shared, t: Token) => s.contracts[t === "XLM" ? "xlm" : "usdc"];

/** Every contract call that opens the pool, the same ones that scripts/new-pool.ts makes for XLM and USDC (own.test.ts compares them), and those for the visitor's own two price sources. */
export function openingCalls(s: Shared, set: Settings, p: Places, salt: string) {
  const { xlm, usdc, pool_factory, insurance_fund } = s.contracts,
    { pool, engine, lock, owner } = p;
  const rule = (t: Token) =>
      t === "XLM" ? { ...s.assets.XLM.price_rule, band_bps: set.band } : s.assets.USDC.price_rule,
    cap = (t: Token) => (t === "XLM" ? s.assets.XLM.hourly_ceiling : set.ceiling);
  const reserve = (t: Token, index: number) =>
    struct(
      Object.fromEntries(
        Object.entries({ ...s.assets[t].reserve, index }).map(([k, v]) => [
          k,
          typeof v === "boolean" ? bool(v) : k === "supply_cap" ? i128(v) : u32(Number(v)),
        ]),
      ),
    );
  const policy = (t: Token) => {
    const { band_bps, require_ref, min_history = 18 } = rule(t),
      asset = stellarAsset(tokenOf(s, t)),
      { records, max_age, min_hold_ledgers, normal_rounds } = s.policy;
    return struct({
      feed: addr(p.feedA),
      feed_asset: asset,
      records: u32(records),
      min_history: u32(min_history),
      max_dev_bps: u32(band_bps),
      band_bps: u32(band_bps),
      max_age: u64(max_age),
      refs: vec([struct({ source: vec([sym("Sep40"), addr(p.feedB), asset]), max_age: u64(s.assets[t].max_age) })]),
      ref_max_dev_bps: u32(gap(band_bps)),
      require_ref: bool(require_ref),
      level: u32(2),
      min_hold_ledgers: u32(min_hold_ledgers),
      normal_rounds: u32(normal_rounds),
    });
  };
  const feed = { on: s.code.feed, fn: "", args: [addr(owner), vec([sym("Other"), sym("USD")]), u32(14), u32(300)] };
  return {
    pool: {
      on: pool_factory,
      fn: "deploy",
      args: [
        addr(owner),
        xdr.ScVal.scvString(s.pool.name),
        xdr.ScVal.scvBytes(bytes(salt)),
        addr(p.feedA),
        u32(s.pool.backstop_take_rate),
        u32(s.pool.max_positions),
        i128(s.pool.min_collateral),
      ],
    },
    engine: { on: s.code.engine, fn: "", args: [addr(owner), addr(owner)], salt: saltFor(salt, "engine") },
    lock: { on: s.code.lock, fn: "", args: [addr(owner), addr(pool), addr(engine)], salt: saltFor(salt, "lock") },
    feedA: { ...feed, salt: saltFor(salt, "feedA") },
    feedB: { ...feed, salt: saltFor(salt, "feedB") },
    queueXLM: { on: pool, fn: "queue_set_reserve", args: [addr(xlm), reserve("XLM", 0)] },
    queueUSDC: { on: pool, fn: "queue_set_reserve", args: [addr(usdc), reserve("USDC", 1)] },
    addXLM: { on: pool, fn: "set_reserve", args: [addr(xlm)] },
    addUSDC: { on: pool, fn: "set_reserve", args: [addr(usdc)] },
    policyXLM: { on: engine, fn: "set_policy", args: [addr(pool), addr(xlm), policy("XLM")] },
    policyUSDC: { on: engine, fn: "set_policy", args: [addr(pool), addr(usdc), policy("USDC")] },
    ruleXLM: { on: lock, fn: "set_rule", args: [addr(xlm), i128(BigInt(cap("XLM")) * UNIT), u32(100)] },
    ruleUSDC: { on: lock, fn: "set_rule", args: [addr(usdc), i128(BigInt(cap("USDC")) * UNIT), u32(100)] },
    offer: { on: pool, fn: "propose_admin", args: [addr(lock)] },
    install: { on: lock, fn: "install", args: [] },
    /** Whoever buys the insurance has to be added to these two. */
    shares: {
      on: s.contracts.insurance_shares,
      fn: "join_pool",
      args: [
        i128(s.insurance.shares),
        vec([i128(BigInt(s.insurance.needs.sBLND * 2) * UNIT), i128(BigInt(s.insurance.needs.sUSDC * 2) * UNIT)]),
      ],
    },
    insure: { on: insurance_fund, fn: "deposit", args: [addr(pool), i128(s.insurance.shares)] },
    status: { on: lock, fn: "set_status", args: [u32(3)] },
    go: { on: pool, fn: "update_status", args: [] },
    rigA: rig(p.feedA, s, false),
    rigB: rig(p.feedB, s, false),
    sayA: say(p.feedA, false),
    sayB: say(p.feedB, false),
  } satisfies Record<string, Call>;
}
/** What a price source may say from now on. `always`: it has no true price, so its whole past is false too. */
const rig = (feed: string, s: Shared, always: boolean): Call => ({
  on: feed,
  fn: "allow_staging",
  args: [
    vec(
      (
        [
          ["XLM", always ? FALSE_PRICE : TRUE_PRICE, FALSE_PRICE],
          ["USDC", 1, 1],
        ] as const
      ).map(([t, normal, bad]) =>
        struct({ asset: stellarAsset(tokenOf(s, t)), normal: i128(feedPrice(normal)), bad: i128(feedPrice(bad)) }),
      ),
    ),
  ],
});
/** Writes 20 prices, five minutes apart, the newest one now. `bad`: the newest one is false. */
const say = (feed: string, bad: boolean): Call => ({ on: feed, fn: "stage", args: [bool(bad)] });
/** 32 bytes, others for each contract of one visitor. */
const saltFor = (salt: string, what: string) =>
  ([...what].map((c) => c.charCodeAt(0).toString(16)).join("") + salt).slice(0, 64);

// ---------------------------------------------------------------- what is kept in this browser
export type Kind = "lend" | "honest" | "repay" | "one" | "every" | "always" | "around" | "ceiling" | "out";
export type Prices = "true" | "one" | "every" | "always";
/** A step that was signed, and what came of it once it is `done`. `hash` is null if the answer was no before anything was sent. */
export interface Mark {
  hash: string | null;
  until: number;
  done?: true;
  ok?: boolean;
  answer?: string;
  got?: number;
}
export interface Entry {
  kind: Kind;
  at: string;
  hash: string | null;
  answer: string;
  /** Pretend dollars that were asked for, and that came out. */ asked: number;
  got: number;
  /** The lock had been taken out. */ out?: true;
  prices: string[];
  ceiling?: number;
}
export interface Own {
  v: 1;
  at: string;
  salt: string;
  set: Settings;
  keys: Record<string, string>;
  pool?: string;
  /** The steps of the opening. */
  book: Record<string, Mark>;
  /** Milliseconds of work on the opening so far, and when each part of it was over. */
  spent: number;
  parts: number[];
  opened?: true;
  /** What is going on now, or was when the page was closed. */
  doing?: { kind: Kind; asked: number; ceiling?: number; at: string; book: Record<string, Mark> };
  log: Entry[];
  out?: true;
  prices: { kind: Prices; at: number };
  /** Loans a thief got. Each thief gets one, the next loan has a new thief. */
  thefts: number;
  /** Pretend dollars that the honest borrower owes. */
  owes: number;
}
const KEY = "firebreak-own-pool";
const load = (): Own | null => {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return o?.v === 1 ? o : null;
  } catch {
    return null;
  }
};

export interface View {
  own: Own | null;
  busy: boolean;
  trouble: string | null;
  /** False if this browser keeps nothing, so the pool is gone when the page closes. */ kept: boolean;
  state: State | null;
}
let view: View = { own: load(), busy: false, trouble: null, kept: true, state: null };
const watching = new Set<() => void>();
const show = (news: Partial<View>) => {
  view = { ...view, ...news };
  going("open", view.busy);
  watching.forEach((f) => f());
};
export const subscribe = (f: () => void) => {
  watching.add(f);
  return () => {
    watching.delete(f);
  };
};
export const current = () => view;
/** Changes what is kept, and writes it down at once. */
function keep(change: (o: Own) => Partial<Own>): Own {
  const own = { ...view.own!, ...change(view.own!) };
  let kept = true;
  try {
    localStorage.setItem(KEY, JSON.stringify(own));
  } catch {
    kept = false;
  }
  show({ own, kept });
  return own;
}
export function forget() {
  if (view.busy) return;
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing was kept */
  }
  show({ own: null, trouble: null, state: null });
}
// Another tab of the same browser went on with the pool.
if (typeof addEventListener === "function")
  addEventListener("storage", (e) => {
    if (e.key === KEY && !view.busy) show({ own: load(), state: null });
  });

// ---------------------------------------------------------------- keys
const THIEVES = 3,
  HANDS = 3;
/** Test XLM for each key, from the 10,000 that the owner's key gets from the faucet. The hands only pay fees, so that more calls go out side by side. */
const START: Record<string, number> = {
  lender: 4_000,
  borrower: 1_500,
  ...Object.fromEntries(Array.from({ length: THIEVES }, (_, i) => [`thief${i + 1}`, 400])),
  ...Object.fromEntries(Array.from({ length: HANDS }, (_, i) => [`hand${i + 1}`, 100])),
};
const newKeys = (roles: string[]) => Object.fromEntries(roles.map((r) => [r, Keypair.random().secret()]));
const pairs = new Map<string, Keypair>();
const keyOf = (own: Own, role: string) => {
  const s = own.keys[role];
  let k = pairs.get(s);
  if (!k) pairs.set(s, (k = Keypair.fromSecret(s)));
  return k;
};
export const addressFor = (own: Own, role: string) => keyOf(own, role).publicKey();

export function places(own: Own): Places {
  const owner = addressFor(own, "owner"),
    at = (what: string) => addressOf(owner, saltFor(own.salt, what));
  const p = {
    owner,
    pool: own.pool ?? "",
    engine: at("engine"),
    lock: at("lock"),
    feedA: at("feedA"),
    feedB: at("feedB"),
  };
  know("pool", p.pool);
  know("engine", p.engine);
  know("lock", p.lock);
  return p;
}

// ---------------------------------------------------------------- doing the steps
/** `payer`: the only key that can send it. Otherwise any free one does. `may`: a refusal is a result, not a failure. `who`: whose loan it is. */
interface Step {
  id: string;
  needs?: string[];
  payer?: string;
  may?: true;
  who?: string;
  go: (from: Keypair, note: (s: Signed) => void) => Promise<Landed | null>;
}
/** Keys that are waiting for a ledger. An account can't send a second transaction before its first has landed. */
const inUse = new Set<string>();
async function withKey<T>(payers: string[], job: (from: Keypair) => Promise<T>): Promise<T> {
  let role: string | undefined;
  while (!(role = payers.find((r) => !inUse.has(r)))) await sleep(100);
  inUse.add(role);
  try {
    return await job(keyOf(view.own!, role));
  } finally {
    inUse.delete(role);
  }
}
/** Keys that have an account for sure: the ones from the opening. */
const PAYERS = ["owner", ...Object.keys(START)];
const TRIES = 5;
const plain = (e: unknown) => {
  const text = (e as Error)?.message ?? String(e);
  return /fetch|load failed|network error|timeout|status code|aborted/i.test(text)
    ? "Stellar's test network doesn't answer right now. That has nothing to do with our lock."
    : text;
};

/** Does every step that isn't done, each as soon as what it needs is there. `book`: where the marks are kept. If one fails for good, the others that are on their way are waited for. */
async function perform(
  steps: Step[],
  book: { get: () => Record<string, Mark>; put: (id: string, m: Mark) => void },
): Promise<void> {
  const running = new Map<string, Promise<void>>();
  let failed: unknown = null;
  const one = async ({ id, payer, may, who, go }: Step) => {
    for (let i = 1; ; i++) {
      try {
        const before = book.get()[id];
        let landed: Landed | null = null,
          until = 0;
        // Signed earlier, maybe before the page was closed. It may be on the ledger.
        if (before?.hash) landed = await find({ hash: before.hash, until: before.until });
        if (!landed)
          landed = await withKey(payer ? [payer] : PAYERS, (from) =>
            go(from, (s) => {
              until = s.until;
              book.put(id, s);
            }),
          );
        if (landed && !landed.ok && !may) {
          book.put(id, { hash: null, until: 0 });
          throw new Expired(`A step failed on the network${landed.code ? ` with error ${landed.code}` : ""}.`);
        }
        const got = who && landed?.ok ? Number(movedTo(who, shared!.contracts.usdc, landed.events)) / 1e7 : 0;
        return book.put(id, {
          hash: landed?.hash ?? null,
          until,
          done: true,
          ok: landed?.ok ?? true,
          answer: landed ? answerOf(landed) : "Done",
          got,
        });
      } catch (e) {
        if (may && e instanceof Refused)
          return book.put(id, { hash: null, until: 0, done: true, ok: false, answer: `contract #${e.code}`, got: 0 });
        if (i === TRIES || failed) throw new Error(`Stopped at "${STEPS[id] ?? "the request itself"}". ${plain(e)}`);
        await sleep(1500 * i);
      }
    }
  };
  for (;;) {
    const marks = book.get(),
      left = steps.filter((s) => !marks[s.id]?.done);
    if (!left.length) return;
    if (!failed)
      for (const s of left)
        if (!running.has(s.id) && (s.needs ?? []).every((n) => marks[n]?.done))
          running.set(
            s.id,
            one(s)
              .catch((e) => {
                failed ??= e;
              })
              .finally(() => running.delete(s.id)),
          );
    if (!running.size) throw failed ?? new Error("Nothing is left that can go on.");
    await Promise.race(running.values());
  }
}

/** One thing at a time, also across the tabs of this browser. Pressing twice does nothing. */
async function alone(job: () => Promise<void>): Promise<void> {
  if (view.busy) return;
  show({ busy: true, trouble: null });
  const work = async () => {
    try {
      await job();
    } catch (e) {
      show({ trouble: plain(e) });
    }
  };
  try {
    if (typeof navigator === "undefined" || !navigator.locks) await work();
    else
      await navigator.locks.request(KEY, { ifAvailable: true }, async (lock) => {
        if (lock) return work();
        show({ trouble: "Another tab of this browser is working on your pool. Go on there." });
      });
  } finally {
    show({ busy: false });
  }
}

// ---------------------------------------------------------------- opening
/** The parts a visitor sees, and the steps in each. */
export const PARTS: [says: string, steps: string[]][] = [
  ["Getting pretend money from the test network", ["faucet", "accounts"]],
  ["Making your pool, its lock and two price sources", ["pool", "engine", "lock", "feedA", "feedB", "shares"]],
  ["Writing the rules", ["queueXLM", "queueUSDC", "offer", "policyXLM", "policyUSDC", "rigA", "rigB"]],
  ["The lock takes charge", ["install", "addXLM", "addUSDC", "ruleXLM", "ruleUSDC", "sayA", "sayB", "insure"]],
  ["Opening it for loans", ["status", "go"]],
];
const NEEDS: Record<string, string[]> = {
  accounts: ["faucet"],
  pool: ["accounts"],
  engine: ["accounts"],
  lock: ["accounts"],
  feedA: ["accounts"],
  feedB: ["accounts"],
  shares: ["accounts"],
  queueXLM: ["pool"],
  queueUSDC: ["pool"],
  offer: ["pool"],
  policyXLM: ["engine"],
  policyUSDC: ["engine"],
  rigA: ["feedA"],
  rigB: ["feedB"],
  // From then on the pool obeys the lock, so what its owner has to tell it comes before.
  install: ["lock", "offer", "queueXLM", "queueUSDC"],
  addXLM: ["queueXLM"],
  addUSDC: ["queueUSDC"],
  ruleXLM: ["policyXLM", "lock", "feedA"],
  ruleUSDC: ["policyUSDC", "lock", "feedA"],
  sayA: ["rigA"],
  sayB: ["rigB"],
  insure: ["pool", "shares"],
  // Nobody can borrow before the last call, and by then the lock is in charge and has its rules.
  status: ["install", "addXLM", "addUSDC"],
  go: ["status", "insure", "ruleXLM", "ruleUSDC", "sayA", "sayB"],
};

/** Each step in a few words. */
export const STEPS: Record<string, string> = {
  faucet: "Free test money for your key",
  accounts: "Keys for a lender, a borrower and thieves",
  pool: "Your pool, from Blend's own factory",
  engine: "Your price check",
  lock: "Your lock",
  feedA: "Price source 1",
  feedB: "Price source 2",
  shares: "Buying the insurance that Blend asks for",
  queueXLM: "Loan rules for XLM",
  queueUSDC: "Loan rules for dollars",
  offer: "Offering the pool to the lock",
  policyXLM: "When a price of XLM is normal",
  policyUSDC: "When a price of dollars is normal",
  rigA: "What source 1 may say",
  rigB: "What source 2 may say",
  install: "The lock takes the pool",
  addXLM: "XLM joins the pool",
  addUSDC: "Dollars join the pool",
  ruleXLM: "Ceiling for XLM",
  ruleUSDC: "Ceiling for dollars",
  sayA: "Prices in source 1",
  sayB: "Prices in source 2",
  insure: "Paying the insurance in",
  status: "People may lend",
  go: "People may borrow, through the lock",
};

/** Starts a new pool, or goes on with a half-built one. */
export const open = (set: Settings) =>
  alone(async () => {
    const s = shared;
    if (!s) throw new Error("The parts that all visitors share are missing in this build.");
    if (!ceilingOk(set.ceiling) || !BANDS.includes(set.band)) throw new Error("These settings are outside the limits.");
    if (view.own?.opened) return;
    if (!view.own) {
      const salt = hex(crypto.getRandomValues(new Uint8Array(32)));
      show({
        own: {
          v: 1,
          at: new Date().toISOString(),
          salt,
          set,
          keys: newKeys(PAYERS),
          book: {},
          spent: 0,
          parts: [],
          log: [],
          prices: { kind: "true", at: 0 },
          thefts: 0,
          owes: 0,
        },
      });
      keep(() => ({}));
    }
    const own = view.own!,
      since = Date.now() - own.spent,
      owner = keyOf(own, "owner"),
      lender = keyOf(own, "lender");
    const tick = () =>
      keep((o) => {
        const spent = Date.now() - since;
        return {
          spent,
          parts: PARTS.map(([, ids], i) => o.parts[i] || (ids.every((id) => o.book[id]?.done) ? spent : 0)),
        };
      });
    const book = {
      get: () => view.own!.book,
      put: (id: string, m: Mark) => {
        keep((o) => ({ book: { ...o.book, [id]: m } }));
        if (m.done) tick();
      },
    };
    /** The pool's address comes from Blend's factory. Once it is known, what names the pool can be made in the same moment as the pool. */
    const calls = async () => {
      if (!view.own!.pool) {
        const id = String(
          await wouldReturn(
            owner.publicKey(),
            openingCalls(s, own.set, { ...places(own), pool: s.contracts.xlm }, own.salt).pool,
          ),
        );
        keep(() => ({ pool: id }));
      }
      return openingCalls(s, own.set, places(view.own!), own.salt);
    };
    const steps = PARTS.flatMap(([, ids]) => ids).map((id): Step => {
      if (id === "faucet") return { id, payer: "owner", go: () => faucet(owner.publicKey()) };
      if (id === "accounts")
        return { id, needs: NEEDS[id], payer: "owner", go: (_, note) => accounts(s, own, Object.keys(START), note) };
      return {
        id,
        needs: NEEDS[id],
        go: async (from, note) => {
          const c = (await calls())[id as keyof ReturnType<typeof openingCalls>],
            me = addr(lender.publicKey());
          if (id === "shares") return call(lender, from, { ...c, args: [...c.args, me] }, note);
          if (id === "insure") return call(lender, from, { ...c, args: [me, ...c.args] }, note);
          return call(owner, from, c, note);
        },
      };
    });
    try {
      await perform(steps, book);
    } finally {
      tick();
    }
    const state = await readState(view.own!.pool!, places(own).lock);
    if (!state.locked || state.status !== 1)
      throw new Error("The pool is there, but not in the state it should be in. Forget it and open another one.");
    keep(() => ({ opened: true, prices: { kind: "true", at: Date.now() } }));
    show({ state });
  });

async function faucet(address: string): Promise<Landed | null> {
  if (await exists(address)) return null;
  const hash = await fund(address);
  // The node we ask can be a ledger behind the faucet.
  for (let i = 0; i < 20 && !(await exists(address)); i++) await sleep(700);
  return { hash, ok: true, code: null, events: [], ledger: 0 };
}
/** Makes accounts for more keys and gets them what they need, all in one transaction. The owner pays. */
async function accounts(s: Shared, own: Own, roles: string[], note: (x: Signed) => void) {
  const usdc = new Asset("sUSDC", s.issuer),
    blnd = new Asset("sBLND", s.issuer),
    owner = keyOf(own, "owner");
  const holders = roles.filter((r) => !r.startsWith("hand")),
    at = (r: string) => addressFor(own, r);
  const buy = (buying: Asset, amount: number, price: string) =>
    Operation.manageBuyOffer({
      selling: Asset.native(),
      buying,
      buyAmount: String(amount),
      price,
      source: at("lender"),
    });
  return classic(
    [owner, ...holders.map((r) => keyOf(own, r))],
    [
      ...roles.map((r) =>
        Operation.createAccount({ destination: at(r), startingBalance: String(START[r] ?? START.thief1) }),
      ),
      ...holders.map((r) => Operation.changeTrust({ asset: usdc, source: at(r) })),
      ...(roles.includes("lender")
        ? [
            Operation.changeTrust({ asset: blnd, source: at("lender") }),
            // The offers of scripts/own-pool.ts ask 0.01 and 0.001 XLM. Twice what the insurance needs, because its price moves a little with every visitor.
            buy(usdc, LEND * 10 + s.insurance.needs.sUSDC * 2, "0.011"),
            buy(blnd, s.insurance.needs.sBLND * 2, "0.0011"),
            // For the interest on the honest loans.
            Operation.payment({ asset: usdc, amount: "10", destination: at("borrower"), source: at("lender") }),
          ]
        : []),
    ],
    note,
  );
}

// ---------------------------------------------------------------- what the ledger says
export interface State {
  status: number;
  admin: string;
  /** The lock is the pool's admin and has closed the way around it. */
  locked: boolean;
  /** The pool and the lock run the code that we tested. */
  sameCode: boolean;
  /** Pretend dollars: in the pool now, put in by lenders with interest, and lent out. */
  cash: number;
  supplied: number;
  owed: number;
  /** What the ceiling is, and how much of it is used up in this hour. */
  ceiling: number;
  used: number;
  prices: { a: number; b: number; at: number };
  /** How far the two prices may differ, in hundredths of a percent. */
  gap: number;
}
const MAX = 2n ** 127n - 1n;
/** A pool with its lock, from the network alone. Throws if the two don't belong together. */
export async function readState(pool: string, lock: string): Promise<State> {
  const s = shared!,
    { usdc, xlm } = s.contracts,
    get = async <T>(on: string, fn: string, args: xdr.ScVal[] = []) => (await simulate<T>(on, fn, args)).value;
  const [of, engine, cfg, admin, rule, used, held, reserve, code, lockCode] = await Promise.all([
    get<string>(lock, "pool"),
    get<string>(lock, "engine"),
    get<{ oracle: string; min_collateral: bigint; status: number }>(pool, "get_config"),
    get<string>(pool, "get_admin"),
    get<{ cap: bigint }>(lock, "rule", [addr(usdc)]),
    get<bigint>(lock, "used", [addr(usdc)]),
    get<bigint>(usdc, "balance", [addr(pool)]),
    get<{ data: { b_rate: bigint; b_supply: bigint; d_rate: bigint; d_supply: bigint } }>(pool, "get_reserve", [
      addr(usdc),
    ]),
    codeOf(pool),
    codeOf(lock),
  ]);
  if (of !== pool) throw new Error("This lock belongs to another pool.");
  const policy = await get<{ refs: { source: [string, string] }[]; ref_max_dev_bps: number }>(engine, "policy", [
    addr(pool),
    addr(xlm),
  ]);
  const price = (feed: string) =>
    get<{ price: bigint; timestamp: bigint } | null>(feed, "lastprice", [stellarAsset(xlm)]);
  const [a, b] = await Promise.all([price(cfg.oracle), price(policy.refs[0].source[1])]),
    { data: d } = reserve,
    dollars = (n: bigint, rate: bigint) => Number((n * rate) / 10n ** 12n) / 1e7;
  return {
    status: cfg.status,
    admin,
    locked: admin === lock && cfg.min_collateral === MAX,
    sameCode: code === s.code.pool && lockCode === s.code.lock,
    cash: Number(held) / 1e7,
    supplied: dollars(d.b_supply, d.b_rate),
    owed: dollars(d.d_supply, d.d_rate),
    ceiling: Number(rule.cap) / 1e7,
    used: Number(used) / 1e7,
    prices: { a: Number(a?.price ?? 0) / 1e14, b: Number(b?.price ?? 0) / 1e14, at: Number(a?.timestamp ?? 0) },
    gap: policy.ref_max_dev_bps,
  };
}
/** Reads the visitor's own pool again. Quiet about a failure: the numbers from before stay. */
export async function refresh(): Promise<void> {
  const own = view.own;
  if (!own?.opened) return;
  const state = await readState(own.pool!, places(own).lock).catch(() => null);
  if (state && view.own?.pool === own.pool) show({ state });
}

// ---------------------------------------------------------------- what a visitor does with the pool
/** Blend lends out at most nine tenths of what is there. A little less, because interest grows. */
export const mostToTake = (st: Pick<State, "supplied" | "owed">) =>
  Math.max(0, Math.floor(Math.min(LOOT, st.supplied * 0.89 - st.owed) / 100) * 100);
/** Why a button can't do anything now, in one sentence. Null if it can. */
export function whyNot(kind: Kind, own: Own, st: State | null): string | null {
  if (!st) return "Reading your pool from the network.";
  if (own.out && kind === "around") return "The lock is out, so there is nothing to go around.";
  if (own.out && (kind === "ceiling" || kind === "out")) return "The lock is out already.";
  switch (kind) {
    case "lend":
      return own.log.filter((e) => e.kind === "lend").length >= 10 ? "Your pretend dollars are used up." : null;
    case "repay":
      return own.owes ? null : "There is no honest loan to pay back.";
    case "honest":
      return st.supplied * 0.89 - st.owed < HONEST
        ? "There is no money in your pool. Lend some first."
        : own.owes >= HONEST * 8
          ? "The borrower has no security left. Pay the loans back first."
          : null;
    case "one":
    case "every":
    case "always":
    case "around":
      return mostToTake(st) < 500
        ? "There is too little money in your pool to steal. Lend some first."
        : own.thefts >= 9
          ? "Your pretend money for thieves is used up."
          : null;
    default:
      return null;
  }
}

const wants: Record<Kind, Prices | null> = {
  lend: null,
  repay: null,
  ceiling: null,
  out: null,
  honest: "true",
  one: "one",
  every: "every",
  around: "every",
  always: "always",
};
/** Milliseconds after which prices are written again. The lock takes none that are older than ten minutes. */
const FRESH = 240_000;

/** Does one thing with the pool, or goes on with the one that was interrupted. */
export const act = (kind: Kind, ceiling?: number) =>
  alone(async () => {
    const s = shared!,
      first = view.own;
    if (!first?.opened) return;
    if (!first.doing) {
      const st = await readState(first.pool!, places(first).lock);
      show({ state: st });
      const no = whyNot(kind, first, st);
      if (no) throw new Error(no);
      if (kind === "ceiling" && !ceilingOk(ceiling!)) throw new Error("This ceiling is outside the limits.");
      // A thief at the lock asks for what still fits under the ceiling, or the ceiling would refuse and nobody would see what the lock does about the price. If nothing fits, the thief asks all the same.
      const most = mostToTake(st),
        left = Math.floor((st.ceiling - st.used) / 100) * 100;
      const asked =
        kind === "lend"
          ? LEND
          : kind === "honest"
            ? HONEST
            : kind === "repay"
              ? first.owes
              : wants[kind]
                ? kind !== "around" && !first.out && left >= 100
                  ? Math.min(most, left)
                  : most
                : 0;
      keep(() => ({
        doing: { kind, asked, ...(kind === "ceiling" && { ceiling }), at: new Date().toISOString(), book: {} },
      }));
    }
    const own = view.own!,
      doing = own.doing!,
      p = places(own),
      what = doing.kind,
      want = wants[what],
      role = `thief${own.thefts + 1}`;
    if (want && want !== "true" && !own.keys[role]) keep((o) => ({ keys: { ...o.keys, ...newKeys([role]) } }));
    const steps = stepsOf(s, view.own!, p, role);
    await perform(steps, {
      get: () => view.own!.doing!.book,
      put: (id, m) => keep((o) => ({ doing: { ...o.doing!, book: { ...o.doing!.book, [id]: m } } })),
    });

    const { ask: end, ...others } = view.own!.doing!.book,
      got = end.got ?? 0,
      wrote = steps.some((x) => x.id === "sayA");
    const prices = wrote ? { prices: { kind: want!, at: Date.now() } } : {};
    // A loan that failed for another reason than a rule of the pool or the lock proves nothing.
    if (!end.ok && !isRefusal(end.answer!, atLock({ ...doing, out: own.out }))) {
      keep(() => ({ doing: undefined, ...prices }));
      throw new Error(
        `That didn't work: ${end.answer!.replace("contract #", "error ")}, not refused by our rule. Try again.`,
      );
    }
    keep((o) => ({
      doing: undefined,
      ...prices,
      thefts: o.thefts + Number(want !== null && want !== "true" && got > 0),
      owes: what === "honest" ? o.owes + Math.round(got) : what === "repay" ? 0 : o.owes,
      ...(what === "out" && { out: true as const }),
      ...(what === "ceiling" && { set: { ...o.set, ceiling: doing.ceiling! } }),
      log: [
        ...o.log,
        {
          kind: what,
          at: new Date().toISOString(),
          hash: end.hash,
          answer: end.answer!,
          asked: doing.asked,
          got,
          ...(own.out && { out: true as const }),
          prices: Object.entries(others).flatMap(([id, m]) => (id.startsWith("say") && m.hash ? [m.hash] : [])),
          ...(what === "ceiling" && { ceiling: doing.ceiling }),
        },
      ],
    }));
    if (want && want !== "true")
      finish(
        "open",
        got
          ? own.out
            ? `Without the lock your pool paid ${usd(got)} at a false price.`
            : `Your pool's lock paid ${usd(got)} at a false price.`
          : end.answer === OVER_CEILING
            ? "Your ceiling refused a loan at a false price."
            : "Your pool refused the false price.",
        [own.book.go.hash, end.hash].filter((h) => h !== null),
      );
    await refresh();
  });
/** Gives up what was interrupted, unless it may still land. */
export function drop() {
  const book = view.own?.doing?.book;
  if (!book || view.busy) return;
  if (Object.values(book).some((m) => !m.done && m.hash && m.until * 1000 + 10_000 > Date.now()))
    return show({ trouble: "The request is still on its way. Try again in a minute." });
  // Prices may have been written before it stopped, so the next one writes its own.
  keep((o) => ({ doing: undefined, prices: { ...o.prices, at: 0 } }));
  show({ trouble: null });
  void refresh();
}

/** The steps of what is going on: first the prices it needs, then the one call that counts, `ask`. */
function stepsOf(s: Shared, own: Own, p: Places, role: string): Step[] {
  const { kind: what, asked, ceiling, book } = own.doing!,
    want = wants[what],
    { xlm, usdc } = s.contracts,
    owner = keyOf(own, "owner");
  const as = (who: string, on: string, fn: string, args: xdr.ScVal[]): Step => ({
    id: "ask",
    ...(who !== "owner" && { payer: who }),
    go: (from, note) => call(keyOf(own, who), from, { on, fn, args }, note),
  });
  const request = (address: string, amount: bigint, request_type: number) => ({ address, amount, request_type });
  if (what === "ceiling")
    return [as("owner", p.lock, "set_rule", [addr(usdc), i128(BigInt(ceiling!) * UNIT), u32(100)])];
  if (what === "out") return [as("owner", p.lock, "give_back", [addr(p.owner)])];
  if (what === "lend")
    return [as("lender", p.pool, "submit", blendRequests(addressFor(own, "lender"), [request(usdc, units(LEND), 0)]))];
  // Paying back and taking the security home goes straight to the pool. The lock has no say in it. Blend sends back what is too much.
  if (what === "repay")
    return [
      as(
        "borrower",
        p.pool,
        "submit",
        blendRequests(addressFor(own, "borrower"), [
          request(usdc, units(own.owes + 5), 5),
          request(xlm, units(1_000_000), 3),
        ]),
      ),
    ];

  const steps: Step[] = [],
    needs: string[] = [];
  if (want !== "true" || own.prices.kind !== "true" || Date.now() - own.prices.at > FRESH || book.sayA) {
    const turn = (want === "always") !== (own.prices.kind === "always") || !own.prices.at;
    for (const [n, feed] of [
      ["A", p.feedA],
      ["B", p.feedB],
    ] as const) {
      if (turn)
        steps.push({ id: `rig${n}`, go: (from, note) => call(owner, from, rig(feed, s, want === "always"), note) });
      steps.push({
        id: `say${n}`,
        needs: turn ? [`rig${n}`] : [],
        go: (from, note) => call(owner, from, say(feed, want === "every" || (want === "one" && n === "A")), note),
      });
      needs.push(`say${n}`);
    }
  }
  const who = what === "honest" ? "borrower" : role,
    me = keyOf(own, who),
    address = me.publicKey(),
    on = own.out || what === "around" ? p.pool : p.lock;
  if (!PAYERS.includes(who)) {
    steps.push({ id: "accounts", payer: "owner", go: (_, note) => accounts(s, own, [who], note) });
    needs.push("accounts");
  }
  // The security goes in with the same request. A hair less than the round number, because Blend and the lock round against the borrower, and the last unit would be over the ceiling.
  const loan = units(asked) - 10_000n,
    requests = (n: bigint) => [request(xlm, units(SECURITY), 2), request(usdc, n, 4)];
  steps.push({
    id: "ask",
    needs,
    payer: who,
    may: true,
    who: address,
    go: async (from, note) => {
      // The network's own dry run refuses these two, and then gives nothing to send.
      const like =
        !own.out && (what === "every" || what === "around")
          ? await likeTiny(address, p.lock, on, requests, loan)
          : null;
      return call(
        me,
        from,
        { on, fn: "submit", args: blendRequests(address, requests(loan)) },
        note,
        like ?? undefined,
      );
    },
  });
  return steps;
}
/** The lock's ceiling, and Blend's two checks of a loan against its security. */
export const OVER_CEILING = "contract #2",
  TOO_LITTLE = "contract #1205",
  AROUND = "contract #1224";
/** Did the request go to the visitor's lock, with a real amount? Only then are errors 2 and 8 the lock's own. Blend's pool has an error 8 too, for a negative amount. */
export const atLock = (e: Pick<Entry, "kind" | "asked" | "out">) => !e.out && e.kind !== "around" && e.asked > 0;
export const isRefusal = (answer: string, lock: boolean) =>
  answer.startsWith("Refused: ") || [TOO_LITTLE, AROUND, ...(lock ? [NOT_COVERED, OVER_CEILING] : [])].includes(answer);
