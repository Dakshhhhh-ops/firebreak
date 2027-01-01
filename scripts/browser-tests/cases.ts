// Writes down what the stand-in for Stellar's network (packages/web/src/lab/host.ts) does, for a comparison with Stellar's own host:
// every transaction, what it answered, and a hash of everything that the contracts hold afterwards.
//   node scripts/browser-tests/cases.ts <attacks|checks|big> <seed> <from> <to> [lines of eval/big-tests' draw]   one case a line
// The first line sets the pools up. scripts/browser-tests/host reads the lines and does the same on Stellar's host.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { attempt } from "../../packages/web/src/lab/attack.ts";
import { check, largestLoan } from "../../packages/web/src/lab/checks.ts";
import {
  Host,
  HostError,
  keyOf,
  kind,
  name,
  type Native,
  type Obj,
  type V,
  address,
  sym,
  tagOf,
  u32v,
  vec,
} from "../../packages/web/src/lab/host.ts";
import { BORROW, BRING, ID, type Round, THIEF, type Token, UNIT, World } from "../../packages/web/src/lab/world.ts";
import { CONTRACTS, SETTINGS } from "../../packages/web/src/lab/settings.ts";

type Step = unknown[];
/** A value with its type, for the other side to read. */
export const encode = (v: V): unknown[] => {
  const k = kind(v),
    o = v as Obj;
  if (k === 0) return ["bool", v === 1n];
  if (k === 1) return ["void"];
  if (k === 3 || k === 5 || k === 10) return [{ 3: "u32", 5: "u64", 10: "i128" }[k], keyOf(v).split(":")[1]];
  if (k === 14) return ["string", o.s];
  if (k === 15) return ["symbol", name(v)];
  if (k === 16) return ["vec", o.a.map(encode)];
  if (k === 17) return ["map", o.k.map((x, i) => [encode(x), encode(o.a[i])])];
  if (k === 18) return ["address", o.s];
  throw new Error(`no text for a value of kind ${k}, tag ${typeof v === "bigint" ? tagOf(v) : o.t}`);
};
const PEOPLE = [
  "0owner",
  "0lender",
  "0thief",
  "0debtor",
  "0buyer",
  "0second",
  "0third",
  "0fourth",
  ID.open,
  ID.locked,
  ID.receiver,
  ID.lock,
];
const amount = (v: V | undefined) => (v === undefined ? 0n : BigInt(keyOf(v).split(":")[1]));

class Recorder extends Host {
  steps: Step[] = [];
  private feeds = new Map<string, Native>();
  private told = new Map<string, string>();
  private inside = false;
  private at = "";
  override add(id: string, code: WebAssembly.Module | Native) {
    super.add(id, code);
    if (typeof code === "function") {
      if (id.startsWith("1feed")) this.feeds.set(id, code as Native);
    } else this.steps.push(["add", id, id === ID.lock ? "lock" : id === ID.engine ? "engine" : "pool"]);
  }
  override mark() {
    const m = super.mark();
    if (!this.inside) this.steps.push(["mark", m]);
    return m;
  }
  /** The other side goes back to the time and the prices of that moment too, so they are told again. */
  override rollback(m: number) {
    super.rollback(m);
    if (this.inside) return;
    this.steps.push(["back", m]);
    if (process.env.PUT_BACK !== "clock") {
      this.told.clear();
      this.at = "";
    }
  }
  override write(id: string, k: V, v: V | undefined, type = 1) {
    if (!this.inside) this.steps.push(["mint", id, (k as Obj).s, String(amount(v) - amount(this.read(id, k)))]);
    super.write(id, k, v, type);
  }
  /** Tells the other side the time and the prices, if they have changed. */
  private news() {
    const now = `${this.time}/${this.ledger}`;
    if (now !== this.at) this.steps.push(["time", this.time, this.ledger]);
    this.at = now;
    for (const [id, feed] of this.feeds)
      for (const token of [ID.collateral, ID.loan]) {
        let rounds: unknown = null;
        try {
          const v = feed(this, "prices", [vec(sym("Stellar"), address(token)), u32v(20)]) as Obj | bigint;
          rounds = typeof v === "bigint" ? [] : v.a.map((r) => (r as Obj).a.map((x) => keyOf(x).split(":")[1]));
        } catch (e) {
          if (!(e instanceof HostError)) throw e;
        }
        const text = JSON.stringify(rounds);
        if (this.told.get(id + token) !== text) this.steps.push(["feed", id, token, rounds]);
        this.told.set(id + token, text);
      }
  }
  override transact(signers: string[], id: string, fn: string, args: V[]): V {
    this.news();
    const step: Step = ["call", signers, id, fn, args.map(encode)];
    this.steps.push(step);
    this.inside = true;
    try {
      const v = super.transact(signers, id, fn, args);
      step.push(`ok ${keyOf(v)}`);
      return v;
    } catch (e) {
      if (e instanceof HostError) step.push(e.type === 0 ? `error ${e.code}` : "failed");
      throw e;
    } finally {
      this.inside = false;
      step.push(createHash("sha256").update(this.everything().join("\n")).digest("hex").slice(0, 16));
    }
  }
  everything() {
    return [
      ...[ID.engine, ID.lock, ID.open, ID.locked].flatMap((id) => this.stored(id)),
      ...[ID.collateral, ID.loan].flatMap((t) =>
        PEOPLE.map((who) => `${t} of ${who}: ${amount(this.read(t, address(who)))}`),
      ),
    ];
  }
  /** A new case starts from the pools as they were set up. */
  fresh(w: World) {
    w.reset();
    this.steps = [];
    this.told.clear();
    this.at = "";
  }
}

const [what, seed, from, to, file] = process.argv.slice(2),
  host = new Recorder();
const code = (f: string) => new WebAssembly.Module(readFileSync(new URL(`../../${f}`, import.meta.url)));
const w = new World(
  { lock: code(CONTRACTS.lock.file), engine: code(CONTRACTS.engine.file), pool: code(CONTRACTS.pool.file) },
  SETTINGS,
  host,
);
const out = (o: unknown) => process.stdout.write(`${JSON.stringify(o)}\n`);
out({ case: "setup", people: PEOPLE, steps: host.steps });
if (process.env.SHOW) process.stderr.write(`${host.everything().join("\n")}\n`);

/** One case of eval/big-tests: the prices of one asset, and which side of the loan it is on. Asks for one unit more than the worst price covers, then for the largest loan it covers. */
function big(line: string) {
  const f = line.split(","),
    rounds: Round[] = f
      .slice(7)
      .map((r) => r.split(":"))
      .map(([p, age]) => [BigInt(p), w.now - Number(f[6]) - Number(age)]);
  const t: Token = f[1] === "collateral" ? "collateral" : "loan",
    dollar = 10n ** 14n;
  const near = rounds.slice(0, 20),
    flat = Array.from({ length: 20 }, (_, i) => [dollar, w.now - 20 - i * 300] as const);
  const feed = (t === "loan" ? { loan: near, collateral: flat } : { loan: flat, collateral: near }) satisfies Record<
    Token,
    readonly Round[]
  >;
  w.first = feed;
  w.second = { ...feed, [t]: [[near[0][0], w.now - 20]] };
  // About 1,000 dollars' worth, but never so few units that they can't be counted.
  const brings = t === "collateral" ? (1_000n * UNIT * dollar) / near[0][0] + 100n : 1_000n * UNIT,
    most = largestLoan(w, brings);
  for (const loan of [most + 1n, most]) {
    const before = w.host.mark();
    w.mint("collateral", THIEF, brings);
    w.ask("lock", THIEF, [
      [BRING, "collateral", brings],
      [BORROW, "loan", loan],
    ]);
    w.host.rollback(before);
  }
}
const lines = file ? readFileSync(file, "utf8").trimEnd().split("\n") : [];
for (let n = Number(from); n < Number(to); n++) {
  host.fresh(w);
  if (what === "attacks") attempt(w, Number(seed), n);
  else if (what === "checks") {
    const { wrong } = check(w, SETTINGS, Number(seed), n);
    if (wrong) throw new Error(`test ${n}: ${wrong}`);
  } else big(lines[n]);
  out({ case: `${what} ${n}`, steps: host.steps });
  if (process.env.SHOW) process.stderr.write(`${host.everything().join("\n")}\n`);
}
