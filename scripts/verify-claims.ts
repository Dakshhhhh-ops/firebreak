// Every transaction and contract that README.md, JUDGE.md, docs/JUDGE-MORE.md, CLAIMS.md and its archive docs/archive/EARLIER-LOCKS.md name, read again from the network:
//   node scripts/verify-claims.ts
// No key, no install, Node 22.18 or newer: it uses Node's own fetch and crypto, and reads the network's binary format (XDR) itself.
// What each claim should come to is taken from the records in deployments/*.json, never from the pages. A claim that no record
// covers is a miss. For each transaction: did it succeed or fail, and for a refusal, why: the error of a failed one (from the RPC
// while it keeps it, about a week, then from our saved copy in deployments/evidence, whose envelope must hash to the transaction),
// or the answer of a successful one (`Refused` and its reason), read from the saved result and proven by the hash of it that the
// ledger keeps. For each contract: it exists, and runs the recorded code. Where a page says "Verified Build", that GitHub holds a
// build attestation of that code from this repository. Prints every check and N/N PASS; exits 1 on any miss.
// With --offline the network is not asked: every testnet transaction is read from its saved copy, whose envelope must hash to it,
// so the proof outlives a testnet reset. Contracts and mainnet transactions are left out then.
import { summary, type Result } from "./claims-summary.ts";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const DOCS = ["README.md", "JUDGE.md", "docs/JUDGE-MORE.md", "CLAIMS.md", "docs/archive/EARLIER-LOCKS.md"];
const NET = {
  testnet: {
    horizon: "https://horizon-testnet.stellar.org",
    rpc: "https://soroban-testnet.stellar.org",
    passphrase: "Test SDF Network ; September 2015",
  },
  mainnet: {
    horizon: "https://horizon.stellar.org",
    rpc: "https://mainnet.sorobanrpc.com",
    passphrase: "Public Global Stellar Network ; September 2015",
  },
};
type Net = keyof typeof NET;
const REPO = "Dakshhhhh-ops/firebreak";
const offline = process.argv.includes("--offline");
const WHY = ["", "NoRule", "Abnormal", "CannotJudge", "NoSecondSource", "PoolPriceDiffers", "EngineFailed"]; // scripts/door-lib.ts
const HEX = /^[0-9a-f]{64}$/;
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest();
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const short = (h: string) => `${h.slice(0, 8)}…`;

// ---- XDR, only the parts needed here ----
class Reader {
  b: Buffer;
  at: number;
  constructor(b: Buffer, at = 0) {
    this.b = b;
    this.at = at;
  }
  need(n: number) {
    if (this.at + n > this.b.length) throw new Error("short");
  }
  u32() {
    this.need(4);
    const v = this.b.readUInt32BE(this.at);
    this.at += 4;
    return v;
  }
  i32() {
    this.need(4);
    const v = this.b.readInt32BE(this.at);
    this.at += 4;
    return v;
  }
  skip(n: number) {
    this.need(n);
    this.at += n;
  }
  bytes(n: number) {
    this.need(n);
    const v = this.b.subarray(this.at, this.at + n);
    this.at += n;
    return v;
  }
  opaque() {
    const n = this.u32();
    const v = this.bytes(n);
    this.skip((4 - (n % 4)) % 4);
    return v;
  }
  count() {
    const n = this.u32();
    if (n > (this.b.length - this.at) / 4) throw new Error("count");
    return n;
  }
  flag() {
    const f = this.u32();
    if (f > 1) throw new Error("flag");
    return f === 1;
  }
}
const ERROR_TYPES = [
  "contract",
  "wasmVm",
  "context",
  "storage",
  "object",
  "crypto",
  "events",
  "budget",
  "value",
  "auth",
];
const ERROR_CODES = [
  "arithDomain",
  "indexBounds",
  "invalidInput",
  "missingValue",
  "existingValue",
  "exceededLimit",
  "invalidAction",
  "internalError",
  "unexpectedType",
  "unexpectedSize",
];
function address(r: Reader): string {
  const t = r.i32();
  if (t === 0 || t === 3) {
    r.i32();
    return `@${hex(r.bytes(32))}`;
  }
  if (t === 1 || t === 4) return `@${hex(r.bytes(32))}`;
  if (t === 2) {
    r.skip(8);
    return `@${hex(r.bytes(32))}`;
  }
  throw new Error("address");
}
/** An ScVal: symbols and strings as text, numbers that fit as numbers, vectors as arrays, errors as `contract #8`. */
function scVal(r: Reader): unknown {
  const t = r.i32();
  switch (t) {
    case 0:
      return r.u32() === 1;
    case 1:
    case 20:
      return null;
    case 2: {
      const kind = r.i32(),
        code = r.u32();
      return kind === 0 ? `contract #${code}` : `${ERROR_TYPES[kind] ?? kind} ${ERROR_CODES[code] ?? code}`;
    }
    case 3:
      return r.u32();
    case 4:
      return r.i32();
    case 5:
    case 6:
    case 7:
    case 8:
    case 21:
      r.skip(8);
      return "<64-bit>";
    case 9:
    case 10:
      r.skip(16);
      return "<128-bit>";
    case 11:
    case 12:
      r.skip(32);
      return "<256-bit>";
    case 13:
      return r.opaque();
    case 14:
    case 15:
      return r.opaque().toString("utf8");
    case 16:
      return r.flag() ? Array.from({ length: r.count() }, () => scVal(r)) : null;
    case 17: {
      if (!r.flag()) return null;
      const n = r.count();
      for (let i = 0; i < 2 * n; i++) scVal(r);
      return "<map>";
    }
    case 18:
      return address(r);
    case 19: {
      const exe = r.i32(),
        wasm =
          exe === 0
            ? hex(r.bytes(32))
            : exe === 1
              ? null
              : (() => {
                  throw new Error("executable");
                })();
      if (r.flag()) {
        const n = r.count();
        for (let i = 0; i < 2 * n; i++) scVal(r);
      }
      return { wasm };
    }
    default:
      throw new Error(`scval ${t}`);
  }
}
/** A ContractEvent; returns its topics. */
function contractEvent(r: Reader): unknown[] {
  if (r.i32() !== 0) throw new Error("ext");
  if (r.flag()) r.skip(32);
  if (r.u32() > 2) throw new Error("event type");
  if (r.i32() !== 0) throw new Error("body");
  const topics = Array.from({ length: r.count() }, () => scVal(r));
  scVal(r);
  return topics;
}
const list = (r: Reader, item: (r: Reader) => unknown) => {
  const n = r.count();
  for (let i = 0; i < n; i++) item(r);
};
const tries = (f: () => void) => {
  try {
    f();
    return true;
  } catch {
    return false;
  }
};

/** The error a failed transaction stopped with, from its diagnostic events, in the words of scripts' `onChainError`. */
function errorOf(diagnosticEventsXdr: string[]): string | null {
  for (const e of diagnosticEventsXdr) {
    const r = new Reader(Buffer.from(e, "base64"));
    r.u32(); // inSuccessfulContractCall
    const topics = contractEvent(r);
    if (topics[0] === "error" && typeof topics[1] === "string") return topics[1];
  }
  return null;
}
/** The hash of (return value, events) that the ledger keeps in the result of a successful contract call. */
function successHash(resultXdr: string): Buffer | null {
  const r = new Reader(Buffer.from(resultXdr, "base64"));
  r.skip(8);
  if (r.i32() !== 0 || r.u32() !== 1 || r.i32() !== 0 || r.i32() !== 24 || r.i32() !== 0) return null; // txSUCCESS, one op, opINNER, INVOKE_HOST_FUNCTION, SUCCESS
  return Buffer.from(r.bytes(32));
}
/** The return value of a call, from its result meta. Taken only if it and the call's events hash to what the ledger holds,
 *  so the meta can come from anywhere: the bytes are found by trying every place, and the hash decides. */
function returnValueOf(metaXdr: string, want: Buffer): unknown {
  const m = Buffer.from(metaXdr, "base64");
  // sorobanMeta's return value: an ScVal, then the transaction's events and the diagnostic events, to the end
  const values: [number, number][] = [];
  for (let p = 0; p + 4 <= m.length; p += 4) {
    const r = new Reader(m, p);
    if (
      tries(() => {
        scVal(r);
        const end = r.at;
        list(r, (x) => {
          x.u32();
          contractEvent(x);
        });
        list(r, (x) => {
          x.u32();
          contractEvent(x);
        });
        if (r.at !== m.length) throw new Error("end");
        values.push([p, end]);
      })
    )
      continue;
  }
  for (let q = 0; q + 4 <= m.length; q += 4) {
    const r = new Reader(m, q);
    if (!tries(() => list(r, contractEvent))) continue;
    const events = m.subarray(q, r.at);
    for (const [p, end] of values)
      if (sha(Buffer.concat([m.subarray(p, end), events])).equals(want)) return scVal(new Reader(m, p));
  }
  throw new Error("no return value in the meta hashes to the result on the ledger");
}
/** What a successful call came to, as the records write it (scripts/door-lib.ts `answerOf`). */
function answerOf(value: unknown): string {
  return Array.isArray(value) && value[0] === "Refused" ? `Refused: ${WHY[value[2] as number] ?? value[2]}` : "Done";
}
/** Whether a saved envelope is the transaction with this hash. */
function envelopeIs(envelopeXdr: string, hash: string, net: Net): boolean {
  const e = Buffer.from(envelopeXdr, "base64");
  if (e.readInt32BE(0) !== 2) return false; // ENVELOPE_TYPE_TX; fee bumps are not in our records
  for (let n = 0; n < 20; n++) {
    const at = e.length - 4 - 72 * n;
    if (at < 4 || e.readUInt32BE(at) !== n) continue;
    if (sha(Buffer.concat([sha(NET[net].passphrase), e.subarray(0, 4), e.subarray(4, at)])).toString("hex") === hash)
      return true;
  }
  return false;
}
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function contractBytes(id: string): Buffer {
  let bits = "";
  for (const c of id) bits += B32.indexOf(c).toString(2).padStart(5, "0");
  const raw = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  return raw.subarray(1, 33);
}

// ---- The network ----
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function get(url: string, init?: RequestInit): Promise<Response> {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }).catch((e: Error) => e);
    if (r instanceof Response && r.status !== 429 && r.status < 500) return r;
    if (i === 4) {
      if (r instanceof Response) return r;
      throw r;
    }
    await sleep(1000 * 2 ** i);
  }
}
async function rpc<T>(net: Net, method: string, params: object): Promise<T> {
  const r = await get(NET[net].rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const b = (await r.json()) as { result?: T; error?: { message: string } };
  if (!b.result) throw new Error(`${method}: ${b.error?.message ?? r.status}`);
  return b.result;
}
async function wasmOf(id: string): Promise<string | null | undefined> {
  const c = contractBytes(id),
    key = Buffer.alloc(48);
  key.writeInt32BE(6, 0);
  key.writeInt32BE(1, 4);
  c.copy(key, 8);
  key.writeInt32BE(20, 40);
  key.writeInt32BE(1, 44); // contract data, its instance, persistent
  const { entries } = await rpc<{ entries: { xdr: string }[] | null }>("testnet", "getLedgerEntries", {
    keys: [key.toString("base64")],
  });
  if (!entries?.length) return undefined;
  const r = new Reader(Buffer.from(entries[0].xdr, "base64"));
  if (r.i32() !== 6 || r.i32() !== 0) throw new Error("not contract data");
  address(r);
  scVal(r);
  r.i32();
  return (scVal(r) as { wasm: string | null }).wasm;
}

// ---- What the pages claim, and what the records expect ----
type Claim = { kind: "tx" | "contract"; key: string; net: Net; where: string; label: string; line: string };
const claims = new Map<string, Claim>();
for (const doc of DOCS) {
  readFileSync(join(ROOT, doc), "utf8")
    .split("\n")
    .forEach((line, i) => {
      const where = `${doc}:${i + 1}`;
      const labels = new Map([...line.matchAll(/\[([^\]]*)\]\(([^)\s]+)\)/g)].map((m) => [m[2], m[1]]));
      for (const m of line.matchAll(/(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/g)) {
        const link = [...labels.keys()].find((u) => u.includes(m[0]));
        const net: Net = link && /explorer\/public|\/\/horizon\.stellar\.org/.test(link) ? "mainnet" : "testnet";
        if (!claims.has(m[0]))
          claims.set(m[0], { kind: "tx", key: m[0], net, where, label: link ? labels.get(link)! : "", line });
      }
      for (const m of line.matchAll(/\bC[A-Z2-7]{55}\b/g)) {
        // A main-network contract the line links on stellar.expert's public explorer is not ours to check here.
        if ([...labels.keys()].some((u) => u.includes(m[0]) && /explorer\/public/.test(u))) continue;
        const seen = claims.get(m[0]);
        if (seen)
          seen.line += `\n${line}`; // a later line may say "Verified Build"
        else claims.set(m[0], { kind: "contract", key: m[0], net: "testnet", where, label: "", line });
      }
    });
}

/** `kind: "refused"`: the pages say it was refused and not how, so a failure with any error or the answer `Refused` will do.
 *  `claim`: where the pages say it, for expectations that come from the pages (deployments/claims.json), not from a run. */
type Expect = {
  ok?: boolean;
  ledger?: number;
  error?: string;
  answer?: string;
  kind?: string;
  network?: string;
  claim?: string;
  file: string;
};
const expected = new Map<string, Expect[]>(),
  codeOf = new Map<string, Set<string | null>>();
const add = (h: string, e: Expect) => (expected.get(h) ?? expected.set(h, []).get(h)!).push(e);
function walk(o: unknown, file: string): void {
  if (!o || typeof o !== "object") return;
  const x = o as Record<string, unknown>;
  const hash =
    typeof x.hash === "string" && HEX.test(x.hash) ? x.hash : typeof x.tx === "string" && HEX.test(x.tx) ? x.tx : null;
  if (hash && (typeof x.ok === "boolean" || x.kind === "refused")) {
    const { ok, ledger, error, answer, kind, network, claim } = x as Omit<Expect, "file">;
    add(hash, {
      ok,
      ledger: typeof ledger === "number" ? ledger : undefined,
      error,
      answer,
      kind,
      network,
      claim,
      file,
    });
  }
  const inner = x.tx as Record<string, unknown> | undefined;
  if (inner && typeof inner === "object" && typeof inner.hash === "string" && typeof x.answer === "string")
    add(inner.hash, { ok: inner.ok as boolean, answer: x.answer, file });
  if (typeof x.id === "string" && /^C[A-Z2-7]{55}$/.test(x.id) && "wasm_sha256" in x)
    (codeOf.get(x.id) ?? codeOf.set(x.id, new Set()).get(x.id)!).add(x.wasm_sha256 as string | null);
  for (const v of Object.values(x)) walk(v, file);
}
const DEPLOYMENTS = join(ROOT, "deployments");
for (const f of readdirSync(DEPLOYMENTS).filter((f) => f.endsWith(".json")))
  walk(JSON.parse(readFileSync(join(DEPLOYMENTS, f), "utf8")), f);
/** One expectation per hash, or why the records disagree. */
function expectOf(h: string): Expect | string {
  const all = expected.get(h);
  if (!all) return "no expectation recorded in deployments/*.json";
  const one: Expect = { file: [...new Set(all.map((e) => (e.claim ? `${e.file} (${e.claim})` : e.file)))].join(", ") };
  for (const k of ["ok", "ledger", "error", "answer", "kind", "network"] as const) {
    const seen = [...new Set(all.map((e) => e[k]).filter((v) => v !== undefined))];
    if (seen.length > 1) return `the records disagree on ${k}: ${seen.join(" / ")}`;
    if (seen.length) (one as Record<string, unknown>)[k] = seen[0];
  }
  return one;
}
type Saved = {
  hash: string;
  status: string;
  ledger: number;
  envelopeXdr: string;
  resultXdr: string;
  resultMetaXdr: string;
  diagnosticEventsXdr?: string[];
};
const saved = new Map<string, Saved>();
const EVIDENCE = join(DEPLOYMENTS, "evidence"),
  wanted = new Set(claims.keys());
for (const f of readdirSync(EVIDENCE).filter((f) => f.endsWith(".jsonl")))
  for (const l of readFileSync(join(EVIDENCE, f), "utf8").split("\n")) {
    const h = l.slice(9, 73); // every line starts {"hash":"
    if (wanted.has(h)) saved.set(h, JSON.parse(l) as Saved);
  }
// A self-check on every run: a saved copy must not pass for another transaction, nor a return value for another result.
const [sample] = [...saved.values()].filter((s) => successHash(s.resultXdr));
if (sample) {
  const other = sample.hash.replace(/^./, (x) => (x === "0" ? "1" : "0"));
  if (envelopeIs(sample.envelopeXdr, other, "testnet") || !envelopeIs(sample.envelopeXdr, sample.hash, "testnet"))
    throw new Error("self-check: envelopeIs");
  const wrong = Buffer.from(successHash(sample.resultXdr)!);
  wrong[0] ^= 1;
  if (
    tries(() => returnValueOf(sample.resultMetaXdr, wrong)) ||
    !tries(() => returnValueOf(sample.resultMetaXdr, successHash(sample.resultXdr)!))
  )
    throw new Error("self-check: returnValueOf");
}
/** The sha256 of every file of code in the repository that a record could name. */
const files = new Map<string, string>();
for (const dir of [
  "deployments/wasm",
  ...readdirSync(join(ROOT, "vendor"), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => `vendor/${d.name}`),
])
  for (const f of readdirSync(join(ROOT, dir)).filter((f) => f.endsWith(".wasm")))
    files.set(sha(readFileSync(join(ROOT, dir, f))).toString("hex"), `${dir}/${f}`);

// ---- The checks ----
const results: Result[] = [];
function say(ok: boolean, text: string) {
  results.push({ ok, text });
  console.log(`${ok ? "PASS" : "FAIL"} ${text}`);
}

async function checkTx(c: Claim): Promise<void> {
  const head = `tx ${short(c.key)} ${c.net} (${c.where}${c.label ? ` "${c.label}"` : ""})`;
  if (files.has(c.key)) return say(true, `code ${short(c.key)} (${c.where}): the sha256 of ${files.get(c.key)}`);
  const e = expectOf(c.key);
  if (typeof e === "string") return say(false, `${head}: ${e}`);
  const copy = saved.get(c.key);
  let h: { successful: boolean; ledger: number; result_xdr: string };
  if (offline) {
    if (!copy || !envelopeIs(copy.envelopeXdr, c.key, c.net))
      return say(false, `${head}: no saved copy whose envelope hashes to it`);
    h = { successful: copy.status === "SUCCESS", ledger: copy.ledger, result_xdr: copy.resultXdr };
  } else {
    const r = await get(`${NET[c.net].horizon}/transactions/${c.key}`);
    if (r.status === 404) return say(false, `${head}: not on ${c.net}`);
    if (!r.ok) return say(false, `${head}: Horizon answered ${r.status}`);
    h = (await r.json()) as typeof h;
  }
  if (e.network !== undefined && e.network !== c.net)
    return say(false, `${head}: the page links it on ${c.net}, ${e.file} says ${e.network}`);
  if (e.ok !== undefined && h.successful !== e.ok)
    return say(
      false,
      `${head}: the network says ${h.successful ? "succeeded" : "failed"}, ${e.file} says ${e.ok ? "succeeded" : "failed"}`,
    );
  const ok = h.successful,
    anyRefusal = e.kind === "refused";
  if (e.ledger !== undefined && h.ledger !== e.ledger)
    return say(false, `${head}: in ledger ${h.ledger}, ${e.file} says ${e.ledger}`);
  // The page's own word must not say the opposite of the record.
  const refused = /refus|fail/i.test(c.label),
    paid = /^(paid|let out|passed|honest|.*loan|one call)/i.test(c.label);
  let came = ok ? "succeeded" : "failed";
  if (!ok) {
    if (e.error === undefined && !anyRefusal) return say(false, `${head}: failed, and no error is recorded to compare`);
    const live = offline
      ? null
      : await rpc<{ status: string; diagnosticEventsXdr?: string[]; events?: { diagnosticEventsXdr?: string[] } }>(
          c.net,
          "getTransaction",
          { hash: c.key },
        ).catch(() => null);
    const events =
      live?.status === "FAILED" ? (live.diagnosticEventsXdr ?? live.events?.diagnosticEventsXdr) : undefined;
    let error: string | null, from: string;
    if (events?.length) [error, from] = [errorOf(events), "the RPC"];
    else if (copy && envelopeIs(copy.envelopeXdr, c.key, c.net))
      [error, from] = [errorOf(copy.diagnosticEventsXdr ?? []), "our saved copy; the RPC keeps errors about a week"];
    else if (anyRefusal) [error, from] = [null, ""];
    else return say(false, `${head}: failed, but the RPC no longer has its error and there is no saved copy`);
    if (e.error !== undefined && error !== e.error)
      return say(false, `${head}: failed with ${error}, ${e.file} says ${e.error}`);
    came = error
      ? `failed with ${error} (from ${from}${e.error === undefined ? "; the pages name no error" : ""})`
      : "failed (its error is no longer readable, and the pages name none)";
  } else {
    // The answer of a successful call, whenever it can be read: the record's answer, and the page's word, are held against it.
    const want = successHash(h.result_xdr);
    let meta = copy?.resultMetaXdr;
    if (want && !meta && !offline)
      meta = (
        await rpc<{ resultMetaXdr?: string }>(c.net, "getTransaction", { hash: c.key }).catch(
          () => ({}) as { resultMetaXdr?: string },
        )
      ).resultMetaXdr;
    const answer = want && meta ? answerOf(returnValueOf(meta, want)) : undefined;
    if (e.answer !== undefined && answer === undefined)
      return say(
        false,
        `${head}: succeeded, but its answer can't be read: no saved copy, and the RPC no longer has it`,
      );
    if (e.answer !== undefined && answer !== e.answer)
      return say(false, `${head}: answered ${answer}, ${e.file} says ${e.answer}`);
    if (anyRefusal && !answer?.startsWith("Refused"))
      return say(
        false,
        `${head}: the pages say it was refused, but it ${answer ? `answered ${answer}` : "succeeded, and its answer can't be read"}`,
      );
    if (refused && e.answer === undefined && !anyRefusal)
      return say(
        false,
        `${head}: the page calls it "${c.label}"; it succeeded${answer ? ` and answered ${answer}` : ""}, but no record gives the answer it should have`,
      );
    if (answer) came = `succeeded and answered ${answer} (proven by the result hash on the ledger)`;
    if (paid && answer && answer !== "Done")
      return say(false, `${head}: the page calls it "${c.label}", but it ${came}`);
  }
  if (refused && ok && !anyRefusal && (e.answer ?? "Done") === "Done")
    return say(false, `${head}: the page calls it "${c.label}", but it ${came}`);
  if (paid && !refused && !ok) return say(false, `${head}: the page calls it "${c.label}", but it ${came}`);
  say(true, `${head}: ${came}, as ${e.file} records`);
}

async function checkContract(c: Claim): Promise<void> {
  const head = `contract ${c.key.slice(0, 8)}… (${c.where})`;
  const code = codeOf.get(c.key);
  const onChain = await wasmOf(c.key);
  if (onChain === undefined) return say(false, `${head}: not on testnet`);
  if (!code) return say(false, `${head}: exists, but no record in deployments/*.json gives the code it should run`);
  if (code.size > 1) return say(false, `${head}: the records disagree on its code: ${[...code].join(" / ")}`);
  const [want] = code;
  if (onChain !== want)
    return say(false, `${head}: runs ${onChain ?? "a Stellar Asset Contract"}, the record says ${want}`);
  if (want === null) return say(true, `${head}: a Stellar Asset Contract, as recorded`);
  say(true, `${head}: runs ${short(want)} as recorded${files.has(want) ? `, the sha256 of ${files.get(want)}` : ""}`);
  if (/Verified Build/.test(c.line)) await checkAttestation(c, want);
}

/** What Stellar Lab's "Verified Build" rests on: the code names this repository (SEP-55), and GitHub holds a build attestation of it. */
async function checkAttestation(c: Claim, wasm: string): Promise<void> {
  const head = `attestation ${short(wasm)} (Stellar Lab's "Verified Build")`,
    file = files.get(wasm);
  const repo =
    file && /source_repo\0*.{4}github:([\w.-]+\/[\w.-]+)/s.exec(readFileSync(join(ROOT, file)).toString("latin1"))?.[1];
  if (repo !== REPO) return say(false, `${head}: the code's source_repo is ${repo}, not github:${REPO}`);
  const token = process.env.GITHUB_TOKEN,
    headers: Record<string, string> = {
      accept: "application/vnd.github+json",
      ...(token && { authorization: `Bearer ${token}` }),
    };
  const r = await get(`https://api.github.com/repos/${REPO}/attestations/sha256:${wasm}`, { headers });
  const reset = r.headers.get("x-ratelimit-remaining") === "0" && Number(r.headers.get("x-ratelimit-reset"));
  if (!r.ok && reset) {
    const skip = `GitHub's hourly limit; run with GITHUB_TOKEN or after ${new Date(reset * 1000).toISOString().slice(11, 16)} UTC to include it`;
    results.push({ ok: false, skip, text: head });
    return console.log(`SKIP ${head}: GitHub answered ${r.status}, ${skip}`);
  }
  if (!r.ok) return say(false, `${head}: GitHub answered ${r.status}`);
  const { attestations = [] } = (await r.json()) as {
    attestations?: { bundle?: { dsseEnvelope?: { payload: string } } }[];
  };
  const statements = attestations.flatMap((a) =>
    a.bundle?.dsseEnvelope
      ? [
          JSON.parse(Buffer.from(a.bundle.dsseEnvelope.payload, "base64").toString()) as {
            subject: { digest: { sha256: string } }[];
            predicate?: { buildDefinition?: { externalParameters?: { workflow?: { repository?: string } } } };
          },
        ]
      : [],
  );
  const built = statements.find(
    (s) =>
      s.subject.some((x) => x.digest.sha256 === wasm) &&
      s.predicate?.buildDefinition?.externalParameters?.workflow?.repository === `https://github.com/${REPO}`,
  );
  say(
    !!built,
    built
      ? `${head}: the code names github:${REPO}, and GitHub holds its build attestation from that repository (the signature itself: \`gh attestation verify\`)`
      : `${head}: GitHub holds no build attestation of it from ${REPO}`,
  );
}

const started = Date.now(),
  queue = [...claims.values()].filter(
    (c) => !offline || (c.kind === "tx" && (c.net === "testnet" || files.has(c.key))),
  );
if (offline)
  console.log(
    `offline: ${claims.size - queue.length} contracts and mainnet transactions left out, the network was not asked`,
  );
await Promise.all(
  Array.from({ length: 12 }, async () => {
    for (let c = queue.shift(); c; c = queue.shift())
      await (c.kind === "tx" ? checkTx(c) : checkContract(c)).catch((e: Error) =>
        say(false, `${c!.kind} ${c!.key.slice(0, 8)}… (${c!.where}): ${e.message}`),
      );
  }),
);
const { line, code } = summary(
  results,
  (Date.now() - started) / 1000,
  `Claims from ${DOCS.join(", ")}; expectations from deployments/*.json`,
);
console.log(`\n${line}`);
process.exitCode = code;
