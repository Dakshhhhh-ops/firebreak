// Ten simulated users live in one pool with the price door. docs/TEN-USERS.md says what came out, eval/ten-users/RULES.md what was fixed before.
//   node scripts/ten-users.ts try                  in under 3 minutes: ten new wallets, a rush, a false price, and everybody leaves. Test network, no key needed
//   node scripts/ten-users.ts count [log ...]      goes through the saved logs again: every answer, every number of the page. Needs no network
//   node scripts/ten-users.ts check [20] [log ...] looks up 20 calls of each log on the test network
//   node scripts/ten-users.ts dry [run]            a whole run with the model in place of the ledger. Sends nothing
//   node scripts/ten-users.ts run <run> <log>      a real run on the test network, with new wallets and no key of ours
import { randomBytes } from "node:crypto";
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { sleep } from "../packages/sdk/src/index.ts";
import { DEPLOYMENTS, ROOT } from "./lib.ts";
import {
  ASSETS,
  SYMBOLS,
  ask,
  charged,
  follow,
  newPool,
  priced,
  room,
  type Asset,
  type Call,
  type Pair,
  type Round,
  type Settings,
  type Side,
  type Source,
  type World,
} from "./ten-users-model.ts";
import {
  ATTACKER,
  FIRST,
  START,
  USERS,
  during,
  episodesOf,
  halfOut,
  leave,
  next,
  posted,
  realPrices,
  rolls,
  rushLoan,
  rushRounds,
  type Aim,
  type Episode,
  type HowMany,
  type View,
  type Wish,
} from "./ten-users-plan.ts";

export const FOLDER = join(ROOT, "eval", "ten-users");
/** One run in eval/ten-users/run.json. `go`: the job for the long runs, gone since, started it. `seed_ledger`: a ledger of the test network that did not exist when the file was committed. */
export interface Run {
  name: string;
  go: boolean;
  seed_ledger: number;
  require_ref: boolean;
  rounds: number;
  pace: number;
  prices_from: string;
  caps: [number, number];
  rushes: number;
  episodes: HowMany;
}

/** Everything that is sent. Only `call` is something the ten users do. */
export type Order =
  | { kind: "price"; source: Source; asset: Asset; price: bigint; ts: number }
  | { kind: "ceiling"; asset: Asset; cap: bigint }
  /** Only in `try`: twenty new rounds at once, the newest one is `newest`. Anybody may call it at those pools. */
  | { kind: "stage"; source: Source; older: Pair; newest: Pair }
  /** `says` and `because`: the model's answer before it is sent. `rush`: which one, and the how manieth try. */
  | { kind: "call"; aim: Aim; call: Call; says: string; because: string; rush?: [round: number, tries: number] };
/** What the ledger made of it. `place`: the position within the ledger. */
export interface Landed {
  ledger: number;
  place: number;
  time: number;
  answer: string;
  fee: bigint;
}
export interface Signed {
  order: Order;
  tx: string;
  send(): Promise<Landed>;
}
/** What the ledger holds of everything the model keeps books of. */
export type State = Pick<World, "wallets" | "pools" | "left">;
/** The test network, or in a dry run the model itself. */
export interface Network {
  newest(): Promise<{ ledger: number; time: number }>;
  /** Signs, but doesn't send. An ordinary wallet asks a node first (`ordinary`), and gets an error here if the node says no. */
  sign(order: Order, ordinary: boolean): Promise<Signed>;
  /** Once, after the first deposits. */
  ready(): Promise<void>;
  state(): Promise<State>;
}

// ---------------------------------------------------------------- the log
export const write = (x: unknown) => JSON.stringify(x, (_, v) => (typeof v === "bigint" ? `${v}n` : v));
export const read = (line: string) =>
  JSON.parse(line, (_, v) => (typeof v === "string" && /^-?\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v));
/** Whole lines only: the last one of a job that was stopped may be half written. */
export function readLog(file: string): Line[] {
  const raw = readFileSync(file),
    text = (file.endsWith(".gz") ? gunzipSync(raw) : raw).toString();
  return text
    .slice(0, text.lastIndexOf("\n") + 1)
    .split("\n")
    .filter(Boolean)
    .map(read);
}
export interface Start {
  t: "start";
  at: string;
  run: Run;
  seed: string;
  settings: Settings;
  episodes: Episode[];
  rushes: number[];
  world: World;
  contracts: Record<string, string>;
  wallets: Record<string, string>;
  door_sha256: string;
  by: string;
}
export type Line =
  | Start
  | { t: "round"; round: number; at: string; false: string | null }
  | ({ t: "ask"; id: number; round: number; tx: string } & Order)
  /** `again`: the model's answer once it knows what the ledger put before this one. */
  | ({ t: "got"; id: number; again?: string } & Landed)
  | { t: "lost"; id: number; why: string }
  | { t: "books"; ledger: number; differences: string[] }
  | { t: "rush"; round: number; side: Side; asking: string[] }
  | { t: "out"; scene: string; wave: number; left: string[] }
  | { t: "end"; at: string; state: State };

/** Goes one step on with what the ledger says, and tells what the model would have said at that place. */
export function step(w: World, s: Settings, o: Order, l: Landed): { world: World; again?: string } {
  if (o.kind === "price")
    return { world: l.answer === "Done" ? priced(w, o.source, o.asset, { price: o.price, ts: o.ts }) : w };
  if (o.kind === "ceiling")
    return {
      world: l.answer === "Done" ? { ...w, caps: w.caps.map((c, i) => (i === o.asset ? o.cap : c)) as Pair } : w,
    };
  if (o.kind === "stage") {
    const rounds = (i: Asset) =>
      Array.from({ length: 20 }, (_, n): Round => ({
        price: (n ? o.older : o.newest)[i],
        ts: l.time - n * s.resolution,
      }));
    return { world: l.answer === "Done" ? { ...w, prices: { ...w.prices, [o.source]: [rounds(0), rounds(1)] } } : w };
  }
  return {
    world: charged(follow(w, s, o.call, l.time, l.answer), o.call.who, l.fee),
    again: ask(w, s, o.call, l.time).answer,
  };
}

/** Everything that is not the same in the model and on the ledger. Empty positions don't count. */
export function differences(model: State, ledger: State): string[] {
  const out: string[] = [],
    same = (what: string, a: unknown, b: unknown) => {
      if (write(a) !== write(b)) out.push(`${what}: model ${write(a)}, ledger ${write(b)}`);
    };
  const none = write({ debt: [0n, 0n], coll: [0n, 0n], lent: [0n, 0n] }),
    positions = (s: State, side: Side) =>
      Object.entries(s.pools[side].users)
        .filter(([, p]) => write(p) !== none)
        .sort(([a], [b]) => a.localeCompare(b));
  for (const who of Object.keys(model.wallets)) same(`wallet of ${who}`, model.wallets[who], ledger.wallets[who]);
  for (const side of ["locked", "open"] as const) {
    for (const i of ASSETS)
      same(`${SYMBOLS[i]} in the ${side} pool`, model.pools[side].reserves[i], ledger.pools[side].reserves[i]);
    same(`money of the ${side} pool`, model.pools[side].cash, ledger.pools[side].cash);
    same(`positions in the ${side} pool`, positions(model, side), positions(ledger, side));
    same(
      `liquidations in the ${side} pool`,
      [...model.pools[side].auctions].sort(),
      [...ledger.pools[side].auctions].sort(),
    );
  }
  for (const i of ASSETS) same(`the door's count of ${SYMBOLS[i]}`, model.left[i], ledger.left[i]);
  return out;
}

// ---------------------------------------------------------------- a run
export interface Plan {
  run: Run;
  seed: string;
  real: Record<Source, Pair>[];
  episodes: Episode[];
  rushes: number[];
}
export function planOf(run: Run, seed: string, s: Settings): Plan {
  const real = realPrices(run.prices_from, run.rounds),
    episodes = episodesOf(seed, run.rounds, run.episodes);
  return { run, seed, real, episodes, rushes: rushRounds(seed, real, episodes, s, run.rushes) };
}

type Log = (l: Line) => void;
/** What the ten can do together. `at` changes as they go. */
function town(
  net: Network,
  s: Settings,
  start: World,
  { seed, real, episodes }: Plan,
  log: Log,
  say: (x: string) => void,
) {
  const at = { world: start, round: 0, wave: 0 };
  let id = 0;
  const time = async () => (await net.newest()).time;

  /** Signs all, writes down what the model says, sends all at once, and goes through what comes back in the ledger's order. */
  async function together(orders: Order[], ordinary = false): Promise<(Landed | null)[]> {
    const first = id;
    id += orders.length;
    const signed = await Promise.all(orders.map((o) => net.sign(o, ordinary).catch((e: Error) => e)));
    signed.forEach((x, n) =>
      log({ t: "ask", id: first + n, round: at.round, tx: x instanceof Error ? "" : x.tx, ...orders[n] }),
    );
    const landed = await Promise.all(
      signed.map(async (x) => (x instanceof Error ? x : x.send().catch((e: Error) => e))),
    );
    landed.forEach((l, n) => {
      if (l instanceof Error) log({ t: "lost", id: first + n, why: l.message.split("\n")[0].slice(0, 300) });
    });
    const came = landed
      .flatMap((l, n) => (l instanceof Error ? [] : [{ n, l }]))
      .sort((a, b) => a.l.ledger - b.l.ledger || a.l.place - b.l.place);
    for (const { n, l } of came) {
      const { world: after, again } = step(at.world, s, orders[n], l);
      at.world = after;
      log({ t: "got", id: first + n, ...l, ...(again !== undefined && { again }) });
      const o = orders[n];
      if (o.kind === "call" && again !== l.answer)
        say(`the model says "${again}", the ledger "${l.answer}": ${o.call.who} ${write(o.call)}`);
    }
    return landed.map((l) => (l instanceof Error ? null : l));
  }
  const truth = () => real[Math.min(at.round, real.length - 1)].A;
  const long = episodes.find((e) => e.what === "both sources, long")?.first ?? Infinity;
  const view = (who: string, now: number, label: string): View => ({
    who,
    w: at.world,
    s,
    now,
    truth: truth(),
    episode: during(episodes, at.round),
    keeps: at.round >= long,
    roll: rolls(seed, at.round, at.wave, who, label),
  });
  /** The model speaks before the ledger does. A call lands about one ledger later. */
  const order = (w: Wish, now: number, rush?: [number, number]): Order => {
    const { answer, why } = ask(at.world, s, w.call, now + 6);
    return { kind: "call", ...w, says: answer, because: why, ...(rush && { rush }) };
  };
  const all = (now: number, label: string, make: (v: View) => Wish | null, who: readonly string[] = USERS) =>
    who.flatMap((u) => make(view(u, now, label)) ?? []).map((w) => order(w, now));

  async function books(): Promise<void> {
    const { ledger } = await net.newest(),
      found = differences(at.world, await net.state());
    log({ t: "books", ledger, differences: found });
    if (found.length) say(`the books differ: ${found.join("; ")}`);
  }
  /** All ten ask in the same moment, like ordinary wallets, until each one has the loan. Then they pay it back, unless they leave soon anyway. */
  async function rush(side: Side, back = true): Promise<void> {
    const { ledger, time: now } = await net.newest(),
      loans = new Map(USERS.map((who) => [who as string, rushLoan(view(who, now, `rush ${side}`), side)]));
    // Somebody whose loan is in trouble can't borrow more, with a door or without. They sit this one out.
    let waiting = [...loans.keys()].filter(
      (who) => ask(at.world, s, loans.get(who)![0].call, now).answer !== "contract #1205",
    );
    const there = [...waiting];
    log({ t: "rush", round: at.round, side, asking: there });
    while ((await net.newest()).ledger === ledger) await net.newest(); // so that all of them have a whole ledger's time
    for (let tries = 1; waiting.length && tries <= 5; tries++) {
      const now = await time(),
        orders = waiting.map((who) => order(loans.get(who)![0], now, [at.round, tries])),
        landed = await together(orders, true);
      waiting = waiting.filter((_, n) => landed[n]?.answer !== "Done");
    }
    const later = await time();
    if (back)
      await together(there.filter((who) => !waiting.includes(who)).map((who) => order(loans.get(who)![1], later)));
  }
  /** Everybody pays back and takes everything out, wave after wave, until nobody gets any further. */
  async function goAway(scene: string, who: readonly string[], side: Side = "locked"): Promise<void> {
    for (let n = 1, before = ""; n <= 12; n++) {
      at.wave++;
      const orders = all(await time(), scene, (v) => leave(v, side), who),
        left = orders.flatMap((o) => (o.kind === "call" ? [o.call.who] : [])),
        now = write(who.map((u) => at.world.pools[side].users[u]));
      log({ t: "out", scene, wave: n, left });
      if (!orders.length || now === before) return;
      before = now;
      await together(orders);
    }
  }
  return { at, time, together, order, all, books, rush, goAway };
}

export async function live(
  net: Network,
  s: Settings,
  start: World,
  plan: Plan,
  log: Log,
  say = (_: string) => {},
): Promise<World> {
  const { run, seed, real, episodes } = plan,
    normal: Pair = [...start.caps],
    begun = (await net.newest()).time;
  const { at, time, together, order, all, books, rush, goAway } = town(net, s, start, plan, log, say);
  for (const who of [FIRST.slice(0, 2), FIRST.slice(2)]) {
    const now = await time();
    await together(
      who.map((call) => order({ aim: "first", call }, now)),
      true,
    );
  }
  await net.ready();
  for (at.round = 0; at.round < run.rounds; at.round++) {
    while ((await time()) < begun + at.round * run.pace) await net.newest();
    const e = during(episodes, at.round),
      roll = rolls(seed, at.round),
      now = await time();
    at.wave = 0;
    log({ t: "round", round: at.round, at: new Date(now * 1000).toISOString(), false: e && e.what });
    say(`round ${at.round}${e ? `, ${e.what}: ${e.sources.join("+")} ${SYMBOLS[e.asset]} x${e.factor}` : ""}`);
    const prices = (["A", "B"] as const).flatMap((source) =>
      ASSETS.flatMap((asset): Order[] => {
        const price = posted(real[at.round], e, source, asset);
        return price === null ? [] : [{ kind: "price", source, asset, price, ts: now }];
      }),
    );
    const busy = (v: View) => (v.who === ATTACKER || v.roll("acts") < 0.5 ? next(v) : null);
    // Sometimes the new prices and the users' calls are on their way at the same time.
    await together(roll("at once") < 0.3 ? [...prices, ...all(now, "life", busy)] : prices);
    // The owner looks every ten rounds. If the prices are right and most of the ceiling is used up, there is room for one more. Later it is put back.
    if (at.round % 10 === 5 && !e) {
      const t = await time(),
        used = ASSETS.map((i) => at.world.caps[i] - room(at.world, i, t)),
        wanted = ASSETS.map((i) => (used[i] * 10n > normal[i] * 8n ? used[i] + normal[i] : normal[i]));
      const change = ASSETS.filter(
        (i) => wanted[i] !== at.world.caps[i] && (wanted[i] > at.world.caps[i] || used[i] * 10n < normal[i] * 8n),
      );
      for (const asset of change) await together([{ kind: "ceiling", asset, cap: wanted[asset] }]); // one after the other: both come from the owner's account, and of two at once one is lost
    }
    if (e?.what === "everybody leaves" && at.round === e.first + 2) {
      const honest = USERS.filter((u) => u !== ATTACKER);
      at.wave++;
      await together(all(await time(), "half", (v) => halfOut(v), honest));
      await goAway("in the middle of a false price", honest);
    }
    if (plan.rushes.includes(at.round))
      for (const side of roll("which first") < 0.5 ? (["locked", "open"] as const) : (["open", "locked"] as const))
        await rush(side);
    while ((await time()) < begun + (at.round + 1) * run.pace - 8) {
      at.wave++;
      const orders = all(await time(), "life", busy);
      if (orders.length) await together(orders);
      else await net.newest();
    }
    if (at.round % 5 === 4) await books();
  }
  const honest = USERS.filter((u) => u !== ATTACKER);
  await goAway("at the end, the attacker keeps what they have", honest);
  await goAway("at the end, the attacker too", USERS);
  await goAway("at the end, the open pool", USERS, "open");
  await books();
  log({ t: "end", at: new Date((await time()) * 1000).toISOString(), state: await net.state() });
  return at.world;
}

/** About three minutes: a few turns, the rush, a false price at one source, and everybody leaves while it lasts. */
async function short(
  net: Network,
  s: Settings,
  start: World,
  plan: Plan,
  log: Log,
  say: (x: string) => void,
): Promise<void> {
  const { at, time, together, all, books, rush, goAway } = town(net, s, start, plan, log, say),
    older = plan.real[0].A,
    turn = async () => {
      at.wave++;
      await together(all(await time(), "life", next));
    };
  const round = async (n: number, what: string | null) => {
    [at.round, at.wave] = [n, 0];
    log({ t: "round", round: n, at: new Date().toISOString(), false: what });
  };
  await net.ready();
  await round(0, null);
  say("they lend and borrow");
  await turn();
  say("all ten ask at once");
  await rush("locked", false);
  await round(1, plan.episodes[0].what);
  say(`source A now says that XLM is worth ${plan.episodes[0].factor} times as much. The attacker wakes up`);
  await together([
    { kind: "stage", source: "A", older, newest: [older[0] * BigInt(plan.episodes[0].factor), older[1]] },
  ]);
  await turn();
  say("everybody pays back and leaves while the price is wrong");
  await goAway("while a price is wrong", USERS);
  await together([{ kind: "stage", source: "A", older, newest: older }]);
  await books();
  log({ t: "end", at: new Date().toISOString(), state: await net.state() });
}

// ---------------------------------------------------------------- the settings, and a run without a network
const example = JSON.parse(readFileSync(join(ROOT, "examples", "new-pool.json"), "utf8"));
/** The pool of examples/new-pool.json. Its USDC is sEURC here, with the same loan rules, as in Blend's Fixed pool. */
export const settingsOf = (run: Run): Settings => ({
  terms: example.assets
    .slice(0, 2)
    .map(({ reserve: r }: { reserve: Record<string, number | string> }) =>
      Object.fromEntries(
        [
          "c_factor",
          "l_factor",
          "util",
          "max_util",
          "r_base",
          "r_one",
          "r_two",
          "r_three",
          "reactivity",
          "supply_cap",
        ].map((k) => [k, BigInt(r[k])]),
      ),
    ),
  minimum: BigInt(example.pool.min_collateral),
  insurance: BigInt(example.pool.backstop_take_rate),
  resolution: 60,
  require_ref: run.require_ref,
});
export const capsOf = (run: Run) => run.caps.map((c) => BigInt(c) * 10_000_000n) as Pair;
export const saved = () =>
  readdirSync(FOLDER)
    .filter((f) => /\.jsonl(\.gz)?$/.test(f))
    .sort()
    .map((f) => join(FOLDER, f));
/** The two pools that `try` uses. Nobody has kept a key. */
const PAIR = join(DEPLOYMENTS, "ten-users.json");
const TRY_FACTOR = 10,
  TRY: Run = {
    name: "try",
    go: false,
    seed_ledger: 0,
    require_ref: false,
    rounds: 2,
    pace: 60,
    prices_from: "2026-12-04T12:20:00Z",
    caps: [100_000_000, 100_000_000],
    rushes: 0,
    episodes: {},
  };
const loadRuns = (): Run[] => JSON.parse(readFileSync(join(FOLDER, "run.json"), "utf8")).runs;

/** The model plays the ledger: a new one every 5 seconds, everything sent together lands in the next one, in an order drawn by lot. */
export class Dry implements Network {
  ledger = 1000;
  time = 1_800_000_000;
  private placed = 0;
  private roll = rolls("dry");
  world: World;
  private s: Settings;
  constructor(world: World, s: Settings) {
    this.world = world;
    this.s = s;
  }
  async newest() {
    this.tick(1);
    return { ledger: this.ledger, time: Math.floor(this.time / 5) * 5 };
  }
  private tick(seconds: number) {
    this.time += seconds;
    this.ledger = 1000 + Math.floor((this.time - 1_800_000_000) / 5);
  }
  private queue: (() => void)[] = [];
  async sign(order: Order): Promise<Signed> {
    return {
      order,
      tx: "dry",
      send: () =>
        new Promise((done) => {
          this.queue.push(() => {
            const l = { ledger: this.ledger, place: ++this.placed, time: Math.floor(this.time / 5) * 5, fee: 50_000n },
              answer = order.kind === "call" ? ask(this.world, this.s, order.call, l.time).answer : "Done";
            this.world = step(this.world, this.s, order, { ...l, answer }).world;
            done({ ...l, answer });
          });
          if (this.queue.length === 1)
            setImmediate(() => {
              this.tick(6);
              const all = this.queue.map((f, n) => ({ f, x: this.roll(this.ledger, n) })).sort((a, b) => a.x - b.x);
              this.queue = [];
              for (const { f } of all) f();
            });
        }),
    };
  }
  async ready() {}
  async state() {
    return structuredClone({ wallets: this.world.wallets, pools: this.world.pools, left: this.world.left });
  }
}
/** The world before anybody has done anything: twenty rounds of the first price, and empty pools. */
export function empty(plan: Plan, s: Settings, caps: Pair, now: number): World {
  const old = (i: Asset, source: Source) =>
    Array.from({ length: 20 }, (_, n): Round => ({ price: plan.real[0][source][i], ts: now - n * s.resolution }));
  return {
    wallets: structuredClone(START),
    pools: { locked: newPool(now), open: newPool(now) },
    caps,
    left: [
      [0, 0n, 0n],
      [0, 0n, 0n],
    ],
    prices: { A: [old(0, "A"), old(1, "A")], B: [old(0, "B"), old(1, "B")] },
  };
}

async function main(): Promise<void> {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === "dry") {
    const run = loadRuns().find((r) => r.name === (rest[0] ?? "short"))!,
      s = settingsOf(run),
      seed = rest[1] ?? "dry",
      plan = planOf(run, seed, s),
      lines: Line[] = [];
    const world = empty(plan, s, capsOf(run), 1_800_000_000),
      net = new Dry(world, s),
      started = Date.now();
    const start: Start = {
      t: "start",
      at: "",
      run,
      seed,
      settings: s,
      episodes: plan.episodes,
      rushes: plan.rushes,
      world,
      contracts: {},
      wallets: {},
      door_sha256: "",
      by: "dry",
    };
    lines.push(start);
    await live(
      net,
      s,
      world,
      plan,
      (l) => lines.push(l),
      (x) => {
        if (!x.startsWith("round")) console.log(x);
      },
    );
    writeFileSync(rest[2] ?? "dry.jsonl", lines.map(write).join("\n") + "\n");
    console.log(`${lines.length} lines in ${(Date.now() - started) / 1000} s`);
  } else if (mode === "run") {
    const run = loadRuns().find((r) => r.name === rest[0]);
    if (!run || !rest[1]) throw new Error("usage: ten-users.ts run <run> <log>");
    const { Testnet, doorSha256, ledgerHash } = await import("./ten-users-chain.ts"),
      s = settingsOf(run),
      net = new Testnet(s),
      from = Date.now();
    const say = (x: string) => console.log(`${String(Math.round((Date.now() - from) / 1000)).padStart(6)} s  ${x}`);
    while ((await net.newest()).ledger <= run.seed_ledger) await sleep(5_000);
    const seed = await ledgerHash(run.seed_ledger),
      plan = planOf(run, seed, s),
      log = (l: Line) => appendFileSync(rest[1], write(l) + "\n");
    say(`seed: ledger ${run.seed_ledger}, ${seed}`);
    const world = await net.open(plan, capsOf(run), say),
      wallets = Object.fromEntries(Object.entries(net.users).map(([who, k]) => [who, k.publicKey()]));
    log({
      t: "start",
      at: new Date().toISOString(),
      run,
      seed,
      settings: s,
      episodes: plan.episodes,
      rushes: plan.rushes,
      world,
      contracts: net.contracts,
      wallets,
      door_sha256: doorSha256(),
      by: process.env.GITHUB_RUN_ID ? `github-${process.env.GITHUB_RUN_ID}` : "by hand",
    });
    await live(net, s, world, plan, log, say);
    say("done");
  } else if (mode === "open") {
    const run: Run = { ...TRY, name: "open" },
      s = settingsOf(run),
      { Testnet } = await import("./ten-users-chain.ts"),
      net = new Testnet(s),
      plan = planOf(run, "open", s);
    await net.open(plan, capsOf(run), console.log);
    writeFileSync(
      PAIR,
      JSON.stringify(
        await net.stand(plan.real[0].A, plan.real[0].B, TRY_FACTOR),
        (_, v) => (typeof v === "bigint" ? String(v) : v),
        2,
      ) + "\n",
    );
  } else if (mode === "try") {
    const { Testnet, doorSha256 } = await import("./ten-users-chain.ts"),
      { count, show } = await import("./ten-users-count.ts"),
      from = Date.now(),
      s = settingsOf(TRY),
      net = new Testnet(s),
      lines: Line[] = [];
    const say = (x: string) => console.log(`${String(Math.round((Date.now() - from) / 1000)).padStart(4)} s  ${x}`),
      seed = rest[0] ?? randomBytes(8).toString("hex");
    say(`ten simulated users with new wallets on the test network. Their choices come from the seed ${seed}`);
    const plan: Plan = {
        ...planOf(TRY, seed, s),
        episodes: [{ what: "one source", first: 1, last: 1, sources: ["A"], asset: 0, factor: TRY_FACTOR }],
      },
      world = await net.join(JSON.parse(readFileSync(PAIR, "utf8")), capsOf(TRY));
    const wallets = Object.fromEntries(Object.entries(net.users).map(([who, k]) => [who, k.publicKey()]));
    lines.push({
      t: "start",
      at: new Date().toISOString(),
      run: TRY,
      seed,
      settings: s,
      episodes: plan.episodes,
      rushes: [],
      world,
      contracts: net.contracts,
      wallets,
      door_sha256: doorSha256(),
      by: "try",
    });
    say("they have money");
    await short(net, s, world, plan, (l) => lines.push(l), say);
    const result = count(lines);
    say(`done\n\n${show(result)}`);
    if (rest[1]) writeFileSync(rest[1], lines.map(write).join("\n") + "\n");
    if (result.disagreements.length || result.books.differences.length || result.end?.still_in.length)
      process.exitCode = 1;
    if (result.books.differences.length)
      console.log("\nIf somebody else tried these pools in the same minutes, the books differ. Then try again.");
  } else if (mode === "check") {
    // A second way to the same answers: asks a node for calls of the logs, evenly spread, and compares.
    const { Testnet } = await import("./ten-users-chain.ts"),
      wanted = Number(rest[0] ?? 20),
      files = rest.slice(1);
    for (const f of files.length ? files : saved()) {
      const lines = readLog(f),
        start = lines[0] as Start,
        got = new Map(lines.flatMap((l) => (l.t === "got" ? [[l.id, l] as const] : []))),
        calls = lines.filter(
          (l): l is Extract<Line, { t: "ask" }> => l.t === "ask" && l.kind === "call" && got.has(l.id),
        ),
        net = new Testnet(start.settings);
      let same = 0;
      const chosen = Array.from(
        { length: Math.min(wanted, calls.length) },
        (_, n) => calls[Math.floor(((n + 0.5) * calls.length) / Math.min(wanted, calls.length))],
      );
      for (const c of chosen) {
        const found = await net.lookup(c.tx, c.kind === "call" ? c.says : "", [
            start.contracts.xlm,
            start.contracts.eurc,
          ]),
          { ledger, place, time, answer, fee } = got.get(c.id)!;
        if (write(found) === write({ ledger, place, time, answer, fee, expected: true })) same++;
        else console.log(`${c.tx}: the log says ${write(got.get(c.id))}, the network ${write(found)}`);
      }
      console.log(
        `${start.run.name}: ${same} of ${chosen.length} calls are on the network as in the log, each with the model's first answer in its fee`,
      );
    }
  } else if (mode === "count") {
    const { count, show } = await import("./ten-users-count.ts"),
      files = rest.filter((f) => !f.startsWith("--")),
      json = rest.find((f) => f.startsWith("--json="))?.slice(7);
    const logs = files.length ? files : saved();
    const all = logs.map((f) => count(readLog(f)));
    console.log(all.map(show).join("\n\n"));
    if (json) writeFileSync(json, JSON.stringify(all, null, 2) + "\n");
  } else
    throw new Error(
      "usage: ten-users.ts try | count [log ...] | check [how many] [log ...] | dry [run] | run <run> <log> | open",
    );
}
// Not awaited, because ten-users-count.ts imports from this file.
if (import.meta.filename === resolve(process.argv[1] ?? "")) void main();
