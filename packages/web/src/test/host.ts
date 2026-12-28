// A small stand-in for Stellar's network, so that contract files run in the browser as they are.
// It has the functions that the lock, the policy engine and Blend's pool ask for. It has no fees, no size or time limits, no
// expiry of stored data and no real signatures: a transaction says who signed it. eval/browser-tests compares it with Stellar's own host.
//
// A value is what the contracts pass around: a 64-bit number whose lowest byte says what it is. Small things are inside it. For bigger
// ones the number only points to an object in a list that is emptied after every transaction. Here such an object is an `Obj`.

export type V = bigint | Obj;
export class Obj {
  /** Set when the object is first used as a storage key. */
  key = "";
  readonly t: number; readonly n: bigint; readonly s: string; readonly a: readonly V[]; readonly k: readonly V[]; readonly b: Uint8Array | null;
  constructor(t: number, n: bigint, s: string, a: readonly V[], k: readonly V[], b: Uint8Array | null) {
    this.t = t; this.n = n; this.s = s; this.a = a; this.k = k; this.b = b;
  }
}

export const VOID = 2n, FALSE = 0n, TRUE = 1n;
const ERROR = 3, U32 = 4, U64_SMALL = 6, U64 = 64, I128_SMALL = 11, I128 = 69, I256_SMALL = 13, I256 = 71, SYMBOL_SMALL = 14, BYTES = 72, STRING = 73, SYMBOL = 74, VEC = 75, MAP = 76, ADDRESS = 77;
/** Error types and codes of the network. */
const CONTRACT = 0, WASM = 1, CONTEXT = 2, STORAGE = 3, OBJECT = 4, VALUE = 8, AUTH = 9;
const ARITH = 0, BOUNDS = 1, MISSING = 3, ACTION = 6, TYPE = 8, SIZE = 9;

const i64 = new BigInt64Array(1), u32 = new Uint32Array(i64.buffer);
const make = (tag: number, body: number) => { u32[0] = tag; u32[1] = body; return i64[0]; };
export const tagOf = (v: bigint) => { i64[0] = v; return u32[0] & 255; };
const bodyOf = (v: bigint) => { i64[0] = v; return u32[1]; };

const NONE: V[] = [];
const num = (t: number, n: bigint) => new Obj(t, n, "", NONE, NONE, null);
const fits = (n: bigint) => n >= -(1n << 55n) && n < 1n << 55n;
export const u32v = (n: number) => make(U32, n);
export const u64v = (n: number | bigint): V => { const x = BigInt(n); return x < 1n << 56n ? BigInt.asIntN(64, (x << 8n) | BigInt(U64_SMALL)) : num(U64, x); };
export const i128v = (n: bigint): V => (fits(n) ? (n << 8n) | BigInt(I128_SMALL) : num(I128, n));
const i256v = (n: bigint): V => (fits(n) ? (n << 8n) | BigInt(I256_SMALL) : num(I256, n));
export const bool = (x: boolean) => (x ? TRUE : FALSE);
export const vec = (...a: V[]) => new Obj(VEC, 0n, "", a, NONE, null);
export const address = (id: string) => new Obj(ADDRESS, 0n, id, NONE, NONE, null);
export const string = (s: string) => new Obj(STRING, 0n, s, NONE, NONE, null);

const CHARS = "_0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const symbols = new Map<string, V>(), names = new Map<bigint, string>();
/** Up to nine characters fit into the number itself. */
export function sym(s: string): V {
  let v = symbols.get(s);
  if (v === undefined) {
    if (s.length > 9) v = new Obj(SYMBOL, 0n, s, NONE, NONE, null);
    else {
      let n = 0n;
      for (const c of s) n = (n << 6n) | BigInt(CHARS.indexOf(c) + 1);
      v = BigInt.asIntN(64, (n << 8n) | BigInt(SYMBOL_SMALL));
    }
    symbols.set(s, v);
  }
  return v;
}
export function name(v: V): string {
  if (typeof v !== "bigint") { if (v.t !== SYMBOL) throw new HostError(VALUE, TYPE); return v.s; }
  let s = names.get(v);
  if (s === undefined) {
    if (tagOf(v) !== SYMBOL_SMALL) throw new HostError(VALUE, TYPE);
    s = "";
    for (let n = BigInt.asUintN(64, v) >> 8n; n; n >>= 6n) s = CHARS[Number(n & 63n) - 1] + s;
    names.set(v, s);
  }
  return s;
}
/** A record, as contracts write it: a map from field names to values. */
export const struct = (o: Record<string, V>) => {
  const k = Object.keys(o).sort();
  return new Obj(MAP, 0n, "", k.map((x) => o[x]), k.map(sym), null);
};
export const field = (v: V, f: string): V => {
  const m = v as Obj, i = m.k.findIndex((x) => name(x) === f);
  if (i < 0) throw new Error(`no field ${f}`);
  return m.a[i];
};
/** A whole number of any kind. */
export function int(v: V): bigint {
  if (typeof v !== "bigint") return v.n;
  const t = tagOf(v);
  if (t === U32 || t === 5) return BigInt(bodyOf(v));
  return t === 6 || t === 8 || t === 9 || t === 10 || t === 12 ? BigInt.asUintN(64, v) >> 8n : v >> 8n;
}

/** What a contract or the network answers when it refuses. `code` is the contract's own number if `type` is 0. Not an `Error`: noting where it came from is slow. */
export class HostError {
  readonly type: number; readonly code: number;
  constructor(type: number, code: number) { this.type = type; this.code = code; }
}
const bad = (type: number, code: number): never => { throw new HostError(type, code); };

/** The order of the network's types, by tag. Small and big numbers of one type are the same type. */
const ORDER: Record<number, number> = { 0: 0, 1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 64: 5, 7: 6, 65: 6, 8: 7, 66: 7, 9: 8, 67: 8, 10: 9, 68: 9, 11: 10, 69: 10, 12: 11, 70: 11, 13: 12, 71: 12, 72: 13, 73: 14, 14: 15, 74: 15, 75: 16, 76: 17, 77: 18 };
export const kind = (v: V) => ORDER[typeof v === "bigint" ? tagOf(v) : v.t];
const list = (a: readonly V[], b: readonly V[]) => {
  for (let i = 0; i < a.length && i < b.length; i++) { const c = compare(a[i], b[i]); if (c) return c; }
  return a.length - b.length;
};
export function compare(a: V, b: V): number {
  if (a === b) return 0;
  const x = kind(a), y = kind(b);
  if (x !== y) return x - y;
  if (x === 15) { const p = name(a), q = name(b); return p < q ? -1 : p > q ? 1 : 0; }
  if (x === 2) return Number(a) % 2 ** 32 - Number(b) % 2 ** 32 || bodyOf(a as bigint) - bodyOf(b as bigint);
  if (x < 13) { const p = x < 2 ? (a as bigint) : int(a), q = x < 2 ? (b as bigint) : int(b); return p < q ? -1 : p > q ? 1 : 0; }
  const p = a as Obj, q = b as Obj;
  if (x === 16) return list(p.a, q.a);
  if (x === 17) return list(p.k, q.k) || list(p.a, q.a);
  if (x === 13) { for (let i = 0; i < p.b!.length && i < q.b!.length; i++) if (p.b![i] !== q.b![i]) return p.b![i] - q.b![i]; return p.b!.length - q.b!.length; }
  return p.s < q.s ? -1 : p.s > q.s ? 1 : 0;
}

/** Text for a value, the same for equal values. Storage keys and the comparison with Stellar's own host use it. */
export function keyOf(v: V): string {
  if (typeof v !== "bigint") {
    if (v.key) return v.key;
    const t = kind(v);
    const s = t < 13 ? `${t}:${v.n}` : t === 13 ? `b${v.b}` : t === 16 ? `[${v.a.map(keyOf)}]` : t === 17 ? `{${v.k.map(keyOf)}|${v.a.map(keyOf)}}` : `${t}"${v.s}"`;
    v.key = s;
    return s;
  }
  const t = kind(v);
  return t === 15 ? `15"${name(v)}"` : t < 3 ? `${t}:${v}` : `${t}:${int(v)}`;
}

/** A contract that the page plays itself: a price source, a token, the insurance fund. */
export type Native = (host: Host, fn: string, args: V[]) => V;
interface Contract { id: string; native: Native | null; module: WebAssembly.Module | null; exports: Record<string, (...a: bigint[]) => bigint>; memory: WebAssembly.Memory | null; bytes: Uint8Array<ArrayBuffer>; view: DataView; failed: number; fixed: number; texts: Map<number, V[]> }

const LIMIT_256 = 1n << 255n, MASK = (1n << 64n) - 1n;
/** A failed call leaves its part of the instance's stack in use. After this many the instance is made anew. */
const FAILS = 12;
/** Rust puts a contract's stack into the first megabyte and its constants after it. */
const STACK = 1_048_576;

export class Host {
  time = 0;
  ledger = 0;
  /** Who signed the transaction that runs. */
  signers = new Set<string>();
  private contracts = new Map<string, Contract>();
  private store = new Map<string, V>();
  /** What the changed entries held before, so that a failure can undo them. */
  private undo: [string, V | undefined][] = [];
  private objects: Obj[] = [];
  /** Lists of names that are known to be in order. */
  private sorted = new Set<V[]>();
  private stack: Contract[] = [];
  private me!: Contract;

  /** `code` runs as it is. A `Native` is played by the page. */
  add(id: string, code: WebAssembly.Module | Native) {
    const native = typeof code === "function" ? (code as Native) : null;
    const c: Contract = { id, native, module: native ? null : (code as WebAssembly.Module), exports: {}, memory: null, bytes: new Uint8Array(0), view: new DataView(new ArrayBuffer(0)), failed: 0, fixed: 0, texts: new Map() };
    if (c.module) {
      // A function that this file doesn't have stops everything here, before anything runs. It never gets a made-up answer.
      const unknown = WebAssembly.Module.imports(c.module).filter((x) => !this.imports[x.module]?.[x.name]);
      if (unknown.length) throw new Error(`The stand-in for the network has no function ${unknown.map((x) => `${x.module}.${x.name}`).join(", ")}, which ${id} asks for.`);
      this.start(c);
    }
    this.contracts.set(id, c);
  }
  private start(c: Contract) {
    const { exports } = new WebAssembly.Instance(c.module!, this.imports);
    c.exports = exports as Contract["exports"];
    c.memory = exports.memory as WebAssembly.Memory;
    c.failed = 0;
    this.look(c);
    if (c.fixed) return;
    // A new instance holds nothing but the file's own constants, above the stack.
    c.fixed = c.bytes.length;
    while (c.fixed > STACK && !c.bytes[c.fixed - 1]) c.fixed--;
  }
  /** After the memory has grown, the old views of it are empty. */
  private look(c: Contract) { c.bytes = new Uint8Array(c.memory!.buffer as ArrayBuffer); c.view = new DataView(c.memory!.buffer); }

  /** One transaction, sent and signed by these people. It is undone if it fails. */
  run = (signers: string[], id: string, fn: string, ...args: V[]) => this.transact(signers, id, fn.startsWith("__") ? "" : fn, args);
  /** Calls the constructor, as the network does once when it stores a contract. */
  create = (signers: string[], id: string, ...args: V[]) => this.transact(signers, id, "__constructor", args);
  transact(signers: string[], id: string, fn: string, args: V[]): V {
    const mark = this.undo.length;
    this.signers = new Set(signers);
    try {
      return this.invoke(id, fn, args);
    } catch (e) {
      this.rollback(mark);
      throw e;
    } finally {
      this.objects.length = 0;
      this.stack.length = 0;
    }
  }
  /** `rollback(mark())` later undoes everything in between. */
  mark() { return this.undo.length; }
  /** Everything that a contract has stored, as text. */
  stored(id: string) { return [...this.store].filter(([k]) => k.startsWith(`${id}/`)).map(([k, v]) => `${k}=${keyOf(v)}`).sort(); }
  rollback(mark: number) {
    while (this.undo.length > mark) {
      const [k, v] = this.undo.pop()!;
      if (v === undefined) this.store.delete(k); else this.store.set(k, v);
    }
  }
  read = (id: string, k: V, type = 1) => this.store.get(`${id}/${type}/${keyOf(k)}`);
  write(id: string, k: V, v: V | undefined, type = 1) {
    const key = `${id}/${type}/${keyOf(k)}`;
    this.undo.push([key, this.store.get(key)]);
    if (v === undefined) this.store.delete(key); else this.store.set(key, v);
  }
  /** Fails unless this address calls or has signed. */
  requireAuth(id: string) {
    const caller = this.stack[this.stack.length - 2];
    if (caller?.id !== id && !this.signers.has(id)) bad(AUTH, ACTION);
  }

  private invoke(id: string, fn: string, args: readonly V[]): V {
    const c = this.contracts.get(id);
    if (!c) return bad(STORAGE, MISSING);
    if (fn.startsWith("__") && this.stack.length) return bad(CONTEXT, ACTION);
    if (this.stack.includes(c)) return bad(CONTEXT, ACTION); // no calls back into a running contract
    const before = this.me;
    this.stack.push(c);
    this.me = c;
    try {
      if (c.native) return c.native(this, fn, args as V[]);
      if (c.failed >= FAILS) this.start(c);
      const f = c.exports[fn];
      if (typeof f !== "function" || f.length !== args.length) return bad(WASM, MISSING);
      let out: bigint;
      try {
        out = f(...args.map(this.out));
      } catch (e) {
        c.failed++;
        // Only a trap of the contract is an answer. A fault in this file is not, and must not be counted as a refusal.
        if (e instanceof WebAssembly.RuntimeError) return bad(WASM, ACTION);
        throw e;
      }
      const v = this.in(out);
      if (typeof v === "bigint" && tagOf(v) === ERROR) { const type = u32[0] >>> 8, code = u32[1]; return type === CONTRACT ? bad(CONTRACT, code) : bad(CONTEXT, ACTION); }
      return v;
    } finally {
      this.stack.pop();
      this.me = before;
    }
  }
  /** The contract that runs. */
  get current() { return this.me.id; }
  private attempt(id: string, fn: string, args: readonly V[]): V {
    const mark = this.undo.length;
    try {
      return this.invoke(id, fn, args);
    } catch (e) {
      if (!(e instanceof HostError)) throw e;
      this.rollback(mark);
      return e.type === CONTRACT ? make(ERROR, e.code) : make(ERROR | (CONTEXT << 8), ACTION);
    }
  }

  private out = (v: V): bigint => (typeof v === "bigint" ? v : make(v.t, this.objects.push(v) - 1));
  private in(v: bigint): V {
    i64[0] = v;
    return (u32[0] & 255) < 64 ? v : (this.objects[u32[1]] ?? bad(OBJECT, MISSING));
  }

  private readonly imports = this.functions();
  /** The functions that contracts may call, under the one-letter names of Stellar's list (env.json in soroban-env-common). */
  private functions() {
    const out = (v: V) => this.out(v), into = (v: bigint) => this.in(v), obj = (v: bigint, t: number) => { const o = this.in(v); return typeof o !== "bigint" && o.t === t ? o : bad(VALUE, TYPE); };
    /** Memory that isn't there fails as on the network, not as a fault of this file. */
    const check = (pos: number, bytes: number) => { const c = this.me; if (!c.bytes.length) this.look(c); if (pos + bytes > c.bytes.length) bad(WASM, BOUNDS); return c.view; };
    const bytes = (pos: number, len: number) => { check(pos, len); return this.me.bytes.subarray(pos, pos + len); };
    const chars = (pos: number, len: number) => { let s = ""; for (const x of bytes(pos, len)) s += String.fromCharCode(x); return s; };
    /** A list of names. Those among the file's constants are read once. */
    const labels = (pos: number, len: number) => {
      const { texts, fixed } = this.me, m = check(pos, 8 * len), known = texts.get(pos * 64 + len);
      if (known) return known;
      let constant = pos >= STACK && pos + 8 * len <= fixed && len < 64;
      const a = Array.from({ length: len }, (_, i) => {
        const p = m.getUint32(pos + 8 * i, true), n = m.getUint32(pos + 8 * i + 4, true);
        constant &&= p >= STACK && p + n <= fixed;
        return sym(chars(p, n));
      });
      if (constant) {
        texts.set(pos * 64 + len, a);
        if (a.every((x, i) => !i || compare(a[i - 1], x) < 0)) this.sorted.add(a);
      }
      return a;
    };
    const vals = (pos: number, len: number) => { const m = check(pos, 8 * len), a: V[] = new Array(len); for (let i = 0; i < len; i++) a[i] = into(m.getBigInt64(pos + 8 * i, true)); return a; };
    const seq = (a: readonly V[]) => out(new Obj(VEC, 0n, "", a, NONE, null)), map = (k: readonly V[], a: readonly V[]) => out(new Obj(MAP, 0n, "", a, k, null));
    const find = (k: readonly V[], x: V) => { let lo = 0, hi = k.length; while (lo < hi) { const m = (lo + hi) >> 1; if (compare(k[m], x) < 0) lo = m + 1; else hi = m; } return lo; };
    const has = (k: readonly V[], i: number, x: V) => i < k.length && compare(k[i], x) === 0;
    const at = (a: readonly V[], i: bigint) => { const n = bodyOf(i); return n < a.length ? out(a[n]) : bad(OBJECT, BOUNDS); };
    const raw = (b: Uint8Array) => out(new Obj(BYTES, 0n, "", NONE, NONE, b));
    const newMap = (sparse: boolean) => (kp: bigint, vp: bigint, n: bigint) => {
      const len = bodyOf(n), keys = labels(bodyOf(kp), len), a = vals(bodyOf(vp), len);
      if (!this.sorted.has(keys)) for (let i = 1; i < len; i++) if (compare(keys[i - 1], keys[i]) >= 0) bad(OBJECT, 2);
      return sparse && a.includes(VOID) ? map(keys.filter((_, i) => a[i] !== VOID), a.filter((x) => x !== VOID)) : map(keys, a);
    };
    const unpack = (sparse: boolean) => (m: bigint, kp: bigint, vp: bigint, n: bigint) => {
      const o = obj(m, MAP), len = bodyOf(n), keys = labels(bodyOf(kp), len), to = bodyOf(vp), mem = check(to, 8 * len);
      if (!sparse && o.k.length !== len) bad(OBJECT, SIZE);
      let j = 0;
      for (let i = 0; i < len; i++) {
        while (sparse && j < o.k.length && compare(o.k[j], keys[i]) < 0) j++;
        const found = j < o.k.length && compare(o.k[j], keys[i]) === 0;
        if (!found && !sparse) bad(VALUE, 2);
        mem.setBigInt64(to + 8 * i, found ? out(o.a[j++]) : VOID, true);
      }
      return VOID;
    };
    const big = (n: bigint) => (n >= -LIMIT_256 && n < LIMIT_256 ? out(i256v(n)) : bad(OBJECT, ARITH));
    const i = (v: bigint) => { const x = into(v), t = typeof x === "bigint" ? tagOf(x) : x.t; if (t !== I256 && t !== I256_SMALL) bad(VALUE, TYPE); return int(x); };
    const piece = (t: number, shift: bigint) => (v: bigint) => BigInt.asIntN(64, obj(v, t).n >> shift);
    const key = (k: bigint, t: bigint) => `${this.me.id}/${t}/${keyOf(into(k))}`;
    const change = (k: string, v: V | undefined) => { this.undo.push([k, this.store.get(k)]); if (v === undefined) this.store.delete(k); else this.store.set(k, v); };
    const need = (k: string) => this.store.get(k) ?? bad(STORAGE, MISSING);
    const missing = (what: string) => () => { throw new Error(`the stand-in has no ${what}`); };

    const all: Record<string, Record<string, (...a: bigint[]) => bigint>> = {
      a: { 0: (who) => { this.requireAuth(obj(who, ADDRESS).s); return VOID; } },
      b: {
        3: (p, n) => raw(bytes(bodyOf(p), bodyOf(n)).slice()),
        8: (b) => u32v(obj(b, BYTES).b!.length),
        b: (b) => { const x = obj(b, BYTES).b!; return x.length ? u32v(x[0]) : bad(OBJECT, BOUNDS); },
        e: (a, b) => { const x = obj(a, BYTES).b!, y = obj(b, BYTES).b!, z = new Uint8Array(x.length + y.length); z.set(x); z.set(y, x.length); return raw(z); },
        f: (b, from, to) => { const x = obj(b, BYTES).b!, s = bodyOf(from), e = bodyOf(to); return s <= e && e <= x.length ? raw(x.slice(s, e)) : bad(OBJECT, BOUNDS); },
        j: (p, n) => { const s = chars(bodyOf(p), bodyOf(n)); return out(new Obj(SYMBOL, 0n, s, NONE, NONE, null)); },
        m: (s, p, k) => { const want = into(s), n = labels(bodyOf(p), bodyOf(k)).findIndex((x) => compare(x, want) === 0); return n < 0 ? bad(VALUE, 2) : u32v(n); },
      },
      c: { _: missing("hash function") },
      d: {
        _: (c, f, a) => out(this.invoke(obj(c, ADDRESS).s, name(into(f)), obj(a, VEC).a)),
        0: (c, f, a) => out(this.attempt(obj(c, ADDRESS).s, name(into(f)), obj(a, VEC).a)),
      },
      i: {
        _: (n) => out(num(U64, BigInt.asUintN(64, n))),
        0: piece(U64, 0n),
        6: (hi, lo) => out(num(I128, (hi << 64n) | (lo & MASK))),
        7: piece(I128, 0n), 8: piece(I128, 64n),
        A: (a, e) => { const x = i(a), p = bodyOf(e); return x > 1n && p > 255 ? bad(OBJECT, ARITH) : big(x ** BigInt(p)); },
        g: (a, b, c, d) => out(num(I256, (a << 192n) | ((b & MASK) << 128n) | ((c & MASK) << 64n) | (d & MASK))),
        h: (b) => { const x = obj(b, BYTES).b!; if (x.length !== 32) bad(VALUE, SIZE); let n = 0n; for (const y of x) n = (n << 8n) | BigInt(y); return big(BigInt.asIntN(256, n)); },
        i: (v) => { let n = BigInt.asUintN(256, i(v)); const x = new Uint8Array(32); for (let j = 31; j >= 0; j--, n >>= 8n) x[j] = Number(n & 255n); return raw(x); },
        j: piece(I256, 192n), k: piece(I256, 128n), l: piece(I256, 64n), m: piece(I256, 0n),
        v: (a, b) => big(i(a) + i(b)), w: (a, b) => big(i(a) - i(b)), x: (a, b) => big(i(a) * i(b)),
        y: (a, b) => { const d = i(b); return d ? big(i(a) / d) : bad(OBJECT, ARITH); },
        z: (a, b) => { const d = i(b); if (!d) bad(OBJECT, ARITH); const r = i(a) % d; return big(r < 0n ? r + (d < 0n ? -d : d) : r); },
      },
      l: {
        _: (k, v, t) => { change(key(k, t), into(v)); return VOID; },
        0: (k, t) => bool(this.store.has(key(k, t))),
        1: (k, t) => out(need(key(k, t))),
        2: (k, t) => { change(key(k, t), undefined); return VOID; },
        7: (k, t) => { need(key(k, t)); return VOID; }, // nothing expires here
        8: () => VOID,
      },
      m: {
        _: () => map(NONE, NONE),
        0: (m, k, v) => { const o = obj(m, MAP), x = into(k), n = find(o.k, x), found = has(o.k, n, x) ? 1 : 0, ks = o.k.slice(), a = o.a.slice(); ks.splice(n, found, x); a.splice(n, found, into(v)); return map(ks, a); },
        1: (m, k) => { const o = obj(m, MAP), x = into(k), n = find(o.k, x); return has(o.k, n, x) ? out(o.a[n]) : bad(OBJECT, MISSING); },
        2: (m, k) => { const o = obj(m, MAP), x = into(k), n = find(o.k, x); if (!has(o.k, n, x)) bad(OBJECT, MISSING); const ks = o.k.slice(), a = o.a.slice(); ks.splice(n, 1); a.splice(n, 1); return map(ks, a); },
        3: (m) => u32v(obj(m, MAP).k.length),
        4: (m, k) => { const o = obj(m, MAP), x = into(k); return bool(has(o.k, find(o.k, x), x)); },
        5: (m, n) => at(obj(m, MAP).k, n), 6: (m, n) => at(obj(m, MAP).a, n),
        7: (m) => seq(obj(m, MAP).k),
        9: newMap(false), a: unpack(false), b: newMap(true), c: unpack(true),
      },
      v: {
        _: () => seq(NONE),
        1: (v, n) => at(obj(v, VEC).a, n),
        2: (v, n) => { const a = obj(v, VEC).a.slice(), j = bodyOf(n); if (j >= a.length) bad(OBJECT, BOUNDS); a.splice(j, 1); return seq(a); },
        3: (v) => u32v(obj(v, VEC).a.length),
        6: (v, x) => seq([...obj(v, VEC).a, into(x)]),
        d: (v, x) => { const y = into(x), n = obj(v, VEC).a.findIndex((z) => compare(z, y) === 0); return n < 0 ? VOID : u32v(n); },
        g: (p, n) => seq(vals(bodyOf(p), bodyOf(n))),
        h: (v, p, n) => { const { a } = obj(v, VEC), len = bodyOf(n), to = bodyOf(p); if (a.length !== len) bad(OBJECT, SIZE); const m = check(to, 8 * len); for (let j = 0; j < len; j++) m.setBigInt64(to + 8 * j, out(a[j]), true); return VOID; },
      },
      x: {
        0: (a, b) => { const c = compare(into(a), into(b)); return c < 0 ? -1n : c > 0 ? 1n : 0n; },
        1: () => VOID, // events are not kept
        3: () => u32v(this.ledger), 4: () => out(u64v(this.time)),
        5: (e) => { i64[0] = e; return (u32[0] & 255) === ERROR ? bad(u32[0] >>> 8, u32[1]) : bad(VALUE, TYPE); },
        7: () => out(address(this.me.id)),
      },
    };
    return all;
  }
}
