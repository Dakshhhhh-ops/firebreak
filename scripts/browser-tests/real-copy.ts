// Writes down what the page "Copy of a real pool" does, for a comparison with Stellar's own host: every transaction, what it answered, and
// a hash of everything that the six contracts hold afterwards. scripts/browser-tests/host/src/bin/real_copy.rs does the same there.
//   (cd packages/web && npm run data) && node scripts/browser-tests/real-copy.ts     one JSON list for each story
// BOOKS=<file> takes other books than the dated ones, see newest-books.mjs.
// Besides the page's four stories: every length of a lie from 1 to 22 rounds, at one source and at both.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  address,
  HostError,
  keyOf,
  kind,
  name,
  type Native,
  type Obj,
  sym,
  u32v,
  type V,
  vec,
} from "../../packages/web/src/lab/host.ts";
import { ASSETS, type Codes, type Copy, RealCopy } from "../../packages/web/src/real/copy.ts";
import { PoolHost } from "../../packages/web/src/real/host.ts";
import { ASKS, BRINGS, HONEST, type Lie, story, TIMES } from "../../packages/web/src/real/scene.ts";

const web = (f: string) => readFileSync(new URL(`../../packages/web/${f}`, import.meta.url));
const copy = JSON.parse(
    (process.env.BOOKS ? readFileSync(process.env.BOOKS) : web("src/generated/realpool.json")).toString(),
  ) as Copy,
  { ids, made, tokens } = copy;
const NAMES = ["pool", "price", "admin", "engine", "switch", "lock"] as const;
const codes = Object.fromEntries(
  NAMES.map((n) => [n, new WebAssembly.Module(web(`public/contracts/${n}.wasm`))]),
) as Codes;
const COMPARED = [ids.pool, ids.price, ids.admin, made.engine, made.switch, made.lock],
  HOLDERS = [ids.pool, ...Object.values(made)];

/** A value with its kind, for the other side to read. */
function plain(v: V): unknown[] {
  const k = kind(v),
    o = v as Obj,
    number: Record<number, string> = { 3: "u32", 5: "u64", 10: "i128" };
  if (k === 0) return ["bool", v === 1n];
  if (number[k]) return [number[k], keyOf(v).split(":")[1]];
  if (k === 15) return ["symbol", name(v)];
  if (k === 16) return ["vec", o.a.map(plain)];
  if (k === 17) return ["map", o.k.map((x, i) => [plain(x), plain(o.a[i])])];
  if (k === 18) return ["address", o.s];
  throw new Error(`no plain form for kind ${k}`);
}

class Recorder extends PoolHost {
  steps: unknown[] = [];
  private feeds = new Map<string, Native>();
  private told = "";
  private inside = false;
  private loading = true;
  override add(id: string, code: WebAssembly.Module | Native) {
    super.add(id, code);
    if (id === ids.first || id === ids.second) this.feeds.set(id, code as Native);
  }
  override write(id: string, k: V, v: V | undefined, type = 1) {
    super.write(id, k, v, type);
    // What the copy begins with is in the other side's copy as well. After that only money for somebody new is written from outside.
    if (!this.inside && !this.loading)
      this.steps.push(["mint", id, ((k as Obj).a[1] as Obj).s, keyOf(v!).match(/10:(\d+)/)![1]]);
  }
  /** Also called once when the copy stands, so that money given before the first call is written down. */
  news() {
    this.loading = false;
    const feeds = [...this.feeds].map(([id, feed]) => [
      id,
      ASSETS.map((a) => [
        a,
        tokens[a],
        (feed(this, "prices", [vec(sym("Other"), sym(a)), u32v(1000)]) as Obj).a.map((r) =>
          (r as Obj).a.map((x) => keyOf(x).split(":")[1]),
        ),
      ]),
    ]);
    const now = JSON.stringify([this.time, this.ledger, feeds]);
    if (now !== this.told) this.steps.push(["now", this.time, this.ledger, feeds]);
    this.told = now;
  }
  override transact(signers: string[], id: string, fn: string, args: V[]): V {
    this.news();
    const step: unknown[] = ["call", signers, id, fn, args.map(plain)],
      mark = this.mark();
    this.steps.push(step);
    this.inside = true;
    try {
      const v = super.transact(signers, id, fn, args);
      step.push(`ok ${keyOf(v)}`);
      return v;
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      if (this.mark() !== mark) throw new Error("a failed call left something behind");
      step.push(e.type === 0 ? `error ${e.code}` : "failed");
      throw e;
    } finally {
      this.inside = false;
      step.push(createHash("sha256").update(this.everything().join("\n")).digest("hex").slice(0, 16));
      if (process.env.SHOW) step.push(this.everything());
    }
  }
  private everything() {
    const of = (token: string, who: string) => {
      const v = this.read(token, vec(sym("Balance"), address(who)));
      return v ? keyOf(v).match(/10:(\d+)/)![1] : "0";
    };
    return [
      ...COMPARED.flatMap((id) => this.stored(id)),
      ...Object.values(tokens).flatMap((t) => HOLDERS.map((who) => `${t} of ${who}: ${of(t, who)}`)),
    ];
  }
}

const out = (name: string, h: Recorder) =>
  process.stdout.write(
    `${JSON.stringify({ case: name, compared: COMPARED, holders: HOLDERS, tokens: Object.values(tokens), made: { [made.engine]: "engine", [made.switch]: "switch", [made.lock]: "lock" }, feeds: [ids.first, ids.second], fund: ids.fund, steps: h.steps })}\n`,
  );
for (const lie of ["one", "all", "long", "out"] as Lie[]) {
  const hosts: Recorder[] = [];
  story(codes, copy, lie, () => {
    const h = new Recorder();
    hosts.push(h);
    const w = new RealCopy(codes, copy, h);
    h.news();
    return w;
  });
  hosts.forEach((h, i) => out(`${lie}, ${i ? "with the lock" : "as it is"}`, h));
}
for (let rounds = 1; rounds <= 22; rounds++)
  for (const second of [1, TIMES]) {
    const h = new Recorder(),
      w = new RealCopy(codes, copy, h);
    h.news();
    w.lockIn();
    w.next();
    for (let n = 0; n < rounds; n++) w.next(TIMES, second);
    w.borrow("lock", "thief", BRINGS, ASKS);
    w.borrow("pool", "stranger", BRINGS, ASKS);
    for (let n = 0; n < 3; n++) {
      w.next();
      w.borrow("lock", "honest", BRINGS, HONEST);
    }
    out(`${rounds} false rounds at ${second === 1 ? "one source" : "both"}`, h);
  }
