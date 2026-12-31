// The slow half of the count in readers/RULES.md: who holds the address of a price feed, and who asked one for a price in the last 7 days.
//   node --max-old-space-size=12000 src/readers-scan.ts <folder> [days]    reads about 30 GB, so it runs on GitHub's machines (.github/workflows/evidence-readers.yml)
// It writes <folder>/scan.json. src/readers.ts makes the count out of that. It keeps nothing about accounts.
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parentPort, Worker, workerData } from 'node:worker_threads';
import { createGunzip, zstdDecompressSync } from 'node:zlib';
import { StrKey, scValToNative, xdr } from '@stellar/stellar-sdk';
import { ARCHIVE, bytes } from './depositors.ts';
import { liveLedgers } from './history.ts';

export interface Feed { address: string; operator: string; what: string; source: string }
const list = (file: string) => JSON.parse(readFileSync(join(import.meta.dirname, '..', 'readers', file), 'utf8'));
export const FEED_LIST: Feed[] = list('feeds.json');
/** Codes of adapters whose functions have names of their own, by the hash of the code: the functions that give a price. Found by reading the first round. */
export const OWN_NAMES: Record<string, string[]> = list('adapters.json');

/** Asking for a price. RULES.md has the list. `verify` counts only at Chainlink's checker of signed prices. */
export const ASKS = ['lastprice', 'price', 'prices', 'twap', 'x_last_price', 'x_price', 'x_prices', 'x_twap', 'read_price_data_for_feed', 'read_price_data',
  'read_prices', 'read_price', 'latest_round', 'get_round', 'get_reference_data', 'get_ref_data', 'verify_update'];
/** Offering one of these makes a contract a price contract. */
export const OFFERS = ['lastprice', 'read_price_data', 'read_price_data_for_feed', 'latest_round', 'get_reference_data'];
const CHECKS = /deviat|max_dev|median|circuit|band|threshold|tolerance/gi;

const bin = (id: string) => Buffer.from(StrKey.decodeContract(id)).toString('latin1');
const str = (id: string) => StrKey.encodeContract(Buffer.from(id, 'latin1'));
const u32 = (...n: number[]) => Buffer.concat(n.map((x) => { const b = Buffer.alloc(4); b.writeUInt32BE(x); return b; }));

// ---- the code of a contract

/** A name of up to 9 letters is a number on Stellar: 6 bits for each letter, and 14 at the end. */
export function asNumber(name: string): bigint {
  let v = 0n;
  for (const c of name) v = (v << 6n) | BigInt('_0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'.indexOf(c) + 1);
  return (v << 8n) | 14n;
}
/** The instruction that loads this number: i64.const, then the number in LEB128. */
export function loads(name: string): Buffer {
  const out = [0x42];
  let v = asNumber(name);
  for (;;) {
    const b = Number(v & 0x7fn);
    v >>= 7n;
    if (v === 0n && !(b & 0x40)) { out.push(b); return Buffer.from(out); }
    out.push(b | 0x80);
  }
}
const REQUESTS = [...new Set([...ASKS, 'verify', ...Object.values(OWN_NAMES).flat()])];
const stored = (name: string) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(asNumber(name)); return b; };
const SHORT = REQUESTS.filter((n) => n.length <= 9).map((n): [string, Buffer, Buffer] => [n, loads(n), stored(n)]);
// Some compilers keep a short name as text like the long ones. Common words such as `price` stand there for other reasons too, so they don't count as text. And `max_price` is no `x_price`.
const AS_TEXT = REQUESTS.filter((n) => n.includes('_') || n === 'lastprice').map((n): [string, RegExp] => [n, new RegExp(n.startsWith('x_') ? `(?<!ma)${n}` : n)]);

export interface Code { offers: string[]; asks: string[]; functions: string[]; checks: string[]; written: string[]; repo: string | null }
export function readCode(wasm: Buffer): Code {
  let at = 8;
  const leb = () => { let n = 0, s = 0, b; do { b = wasm[at++]; n += (b & 0x7f) * 2 ** s; s += 7; } while (b & 0x80); return n; };
  const name = () => { const n = leb(); at += n; return wasm.toString('utf8', at - n, at); };
  const functions = new Set<string>(), data: Buffer[] = [];
  let code: Buffer = Buffer.alloc(0), spec: Buffer = code, meta = '';
  while (at < wasm.length) {
    const id = wasm[at++], size = leb(), end = at + size;
    if (id === 0) {
      const section = name();
      if (section === 'contractspecv0') spec = wasm.subarray(at, end);
      if (section === 'contractmetav0') meta = wasm.toString('latin1', at, end);
    } else if (id === 7) for (let n = leb(); n > 0; n--) { const f = name(), kind = wasm[at++]; leb(); if (kind === 0 && f !== '_') functions.add(f); }
    else if (id === 10) code = wasm.subarray(at, end);
    else if (id === 11) data.push(wasm.subarray(at, end));
    at = end;
  }
  const all = Buffer.concat([...data, spec]).toString('latin1'), strings = Buffer.concat(data), text = strings.toString('latin1');
  return {
    functions: [...functions].sort(), offers: OFFERS.filter((f) => functions.has(f)),
    asks: [...new Set([...SHORT.filter(([, b, c]) => code.includes(b) || strings.includes(c)).map(([n]) => n), ...AS_TEXT.filter(([, r]) => r.test(text)).map(([n]) => n)])],
    checks: spec.length ? [...new Set((all.match(CHECKS) ?? []).map((s) => s.toLowerCase()))].sort() : ['?'],
    written: [...new Set(wasm.toString('latin1').match(/C[A-Z2-7]{55}/g) ?? [])].filter((s) => StrKey.isValidContract(s)),
    repo: meta.match(/github(?:\.com\/|:)([\w.-]+\/[\w.-]+?)(?:\.git)?(?=[^\w.-]|$)/)?.[1] ?? null,
  };
}
// ---- the calls of a ledger

const CALL = Buffer.concat([u32(15, 7), Buffer.from('fn_call\0'), u32(13, 32)]);
export interface Call { from: string | null; to: string; fn: string; ok: boolean }
/** Every call in one unpacked ledger file, by contract ids as raw bytes. The network's own record of a call is an event that starts with the word fn_call. */
export function* calls(b: Buffer): Generator<Call> {
  for (let i = b.indexOf(CALL); i >= 0; i = b.indexOf(CALL, i + 1)) {
    // In front of it: did it succeed, 0, who called (0, or 1 and the id), 2 for this kind of event, 0, and 3 for its three topics.
    if (b.readUInt32BE(i - 4) !== 3 || b.readUInt32BE(i - 12) !== 2) continue;
    const outside = b.readUInt32BE(i - 16) === 0 && b.readUInt32BE(i - 20) === 0 && b.readUInt32BE(i - 24) <= 1;
    if (!outside && b.readUInt32BE(i - 48) !== 1) continue;
    const to = i + CALL.length, n = b.readUInt32BE(to + 36);
    if (b.readUInt32BE(to + 32) !== 15 || n > 32) continue;
    yield { from: outside ? null : b.toString('latin1', i - 44, i - 12), to: b.toString('latin1', to, to + 32), fn: b.toString('latin1', to + 40, to + 40 + n), ok: b.readUInt32BE(outside ? i - 24 : i - 56) === 1 };
  }
}

interface CallCount { used: Map<string, number>; asked: Map<string, number>; other: Map<string, number>; ledgers: number; silent: number; all: number }
const none = (): CallCount => ({ used: new Map(), asked: new Map(), other: new Map(), ledgers: 0, silent: 0, all: 0 });
const add = (m: Map<string, number>, k: string, n = 1) => m.set(k, (m.get(k) ?? 0) + n);

const NAMES = new Set(Object.values(OWN_NAMES).flat());
export function countCalls(b: Buffer, feeds: Set<string>, c: CallCount): void {
  let n = 0;
  for (const { from, to, fn, ok } of calls(b)) {
    n++;
    if (ok) add(c.used, to);
    const asks = feeds.has(to) || ASKS.includes(fn) || NAMES.has(fn);
    // Names of functions come from strangers' contracts. The network allows only letters, digits and _ in them.
    if (asks || /price|oracle|quote/.test(fn) || fn.endsWith('rate')) add(asks ? c.asked : c.other, `${from ? str(from) : ''} ${str(to)} ${fn} ${ok ? 1 : 0}`);
  }
  c.ledgers++; c.all += n;
  if (!n) c.silent++;
}

async function callWorker({ first, last, step }: { first: number; last: number; step: number }) {
  const c = none(), feeds = new Set(FEED_LIST.map((f) => bin(f.address)));
  let next = first;
  await Promise.all(Array.from({ length: 16 }, async () => {
    for (let s; (s = next) <= last;) {
      next += step;
      countCalls(zstdDecompressSync(await liveLedgers(s)), feeds, c);
      if (c.ledgers % 5000 === 0) console.error(`${c.ledgers} ledgers read by one of the workers`);
    }
  }));
  parentPort!.postMessage(c);
}

const closed = async (seq: number) => {
  const l: any = xdr.LedgerCloseMetaBatch.fromXDR(zstdDecompressSync(await liveLedgers(seq))).ledgerCloseMetas[0];
  return Number((l.v2 ?? l.v1).ledgerHeader.header.scpValue.closeTime);
};

async function allCalls(end: number, days: number) {
  const until = await closed(end);
  let lo = end - Math.ceil(days * 24 * 3600 / 4), hi = end; // no ledger closes faster than about 5 seconds
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (await closed(mid) < until - days * 86400) lo = mid; else hi = mid; }
  const total = none();
  await Promise.all([0, 1, 2, 3].map((i) => new Promise<void>((done, fail) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { reads: 'calls', first: hi + i, last: end, step: 4 }, resourceLimits: { maxOldGenerationSizeMb: 3000 } });
    w.on('message', (c: CallCount) => {
      for (const k of ['used', 'asked', 'other'] as const) for (const [id, n] of c[k]) add(total[k], id, n);
      total.ledgers += c.ledgers; total.silent += c.silent; total.all += c.all;
    });
    w.on('error', fail);
    w.on('exit', (code) => (code ? fail(new Error(`worker ended with ${code}`)) : done()));
  })));
  if (total.ledgers !== end - hi + 1) throw new Error(`read ${total.ledgers} ledgers instead of ${end - hi + 1}`);
  return { total, range: { first: hi, last: end, from: new Date((await closed(hi)) * 1000).toISOString(), to: new Date(until * 1000).toISOString() } };
}

// ---- the state files

/** Every record of one unpacked state file, in pieces of any size: `see(buffer, start, end)`, where start is behind the length. */
export async function records(file: AsyncIterable<Uint8Array>, see: (b: Buffer, start: number, end: number) => void): Promise<void> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const part of file) {
    rest = Buffer.concat([rest, part]);
    let at = 0;
    for (let n; at + 4 <= rest.length && at + 4 + (n = rest.readUInt32BE(at) & 0x7fffffff) <= rest.length; at += 4 + n) see(rest, at + 4, at + 4 + n);
    rest = rest.subarray(at);
  }
  if (rest.length) throw new Error('the file ends inside a record');
}

/** What a record is about, without decoding it. `gone`: only the key, because the entry left this list. */
export function head(b: Buffer, at: number): { type: number; gone: boolean; body: number } | null {
  const kind = b.readInt32BE(at); // a whole entry (0 or 2), a key (1), or the file's own head (negative)
  if (kind < 0) return null;
  return kind === 1 ? { type: b.readUInt32BE(at + 4), gone: true, body: at + 8 } : { type: b.readUInt32BE(at + 8), gone: false, body: at + 16 };
}
const DATA = 6, CODE = 7, TTL = 9; // the ledger's kinds of entries
const OWN_ENTRY = u32(20, 1); // the key of a contract's own entry
const ADDRESS = u32(18, 1); // in front of a contract's address inside a value
const BALANCE = Buffer.concat([u32(16, 1, 2, 15, 7), Buffer.from('Balance\0'), ADDRESS]);

/** The contract addresses of `targets` inside one record. */
export function addressesIn(b: Buffer, from: number, end: number, targets: Set<string>): string[] {
  const out = new Set<string>(), record = b.subarray(from, end); // only this record, or each search would run through the whole buffer
  for (let i = record.indexOf(ADDRESS); i >= 0 && i + 40 <= record.length; i = record.indexOf(ADDRESS, i + 4)) {
    const id = record.toString('latin1', i + 8, i + 40);
    if (targets.has(id)) out.add(id);
  }
  return [...out];
}

/** Under which names an address is stored, such as `Oracle` or `Assets.*.oracle`. Addresses and numbers are left out of the names. */
export function places(value: unknown, wanted: Set<string>, path = ''): [string, string][] {
  const clean = (s: string) => (/[GCM][A-Z2-7]{55}|^\d+$|^[0-9a-f]{40,}$/.test(s) ? '*' : s.slice(0, 40));
  if (typeof value === 'string') return wanted.has(value) ? [[value, path]] : [];
  if (!value || typeof value !== 'object' || value instanceof Uint8Array) return [];
  return Object.entries(value).flatMap(([k, v]) => {
    const here = [path, clean(k)].filter(Boolean).join('.');
    return [...[...wanted].filter((w) => k.includes(w)).map((w): [string, string] => [w, `${here} (key)`]), ...places(v, wanted, here)];
  });
}

export interface Held { archived: boolean; wasm: string | null; written: number; until: number | null; places: [string, string][]; tokens: [string, string][]; created?: { ledger: number; exact: boolean } }
export interface Scan {
  ledger: number; range: { first: number; last: number; from: string; to: string }; ledgers: number; silent: number; calls: number;
  contracts_on_network: number; tokens_on_network: number; borrowed_on_network: number; archived_on_network: number; codes_on_network: number; used_on_network: number;
  asked: [string, string, string, number, number][]; // who asked ('' if from outside), whom, with which function, how often with success, and without
  other: [string, string, number][]; // calls with other names that sound like a price: whom, which function, how often
  prices: Record<string, string>; // the price contracts, with the hash of their code
  held: Record<string, Held>; codes: Record<string, Code>; used: Record<string, number>;
}

async function scanState(dir: string, asked: Set<string>, files = Infinity): Promise<Omit<Scan, 'range' | 'ledgers' | 'silent' | 'calls' | 'asked' | 'other' | 'used' | 'used_on_network'>> {
  const state: any = await (await fetch(`${ARCHIVE}/.well-known/stellar-history.json`)).json();
  // What nobody pays for is in the second list. In both, the newest file that mentions an entry is right.
  const jobs = ['currentBuckets', 'hotArchiveBuckets'].flatMap((name, list) => state[name].flatMap((l: any) => [l.curr, l.snap]).filter((h: string) => !/^0+$/.test(h)).map((h: string) => ({ list, h })))
    .map((j, order) => ({ ...j, order, type: (j.list ? xdr.HotArchiveBucketEntry : xdr.BucketEntry) as any, path: join(dir, `${order}.gz`) })).filter((j) => j.order < files);
  const everyFile = async (what: string, work: (j: (typeof jobs)[number]) => Promise<void>) => {
    const todo = [...jobs].reverse();
    await Promise.all([1, 2, 3, 4].map(async () => { for (let j; (j = todo.shift());) await work(j); }));
    console.error(`${what}: ${jobs.length} state files, ${new Date().toISOString()}`);
  };
  const read = (j: (typeof jobs)[number], see: Parameters<typeof records>[1]) => records(createReadStream(j.path, { highWaterMark: 1 << 20 }).pipe(createGunzip({ chunkSize: 1 << 20 })), see);
  await everyFile('downloaded', (j) => pipeline(Readable.from(bytes(`${ARCHIVE}/bucket/${j.h.slice(0, 2)}/${j.h.slice(2, 4)}/${j.h.slice(4, 6)}/bucket-${j.h}.xdr.gz`)), createWriteStream(j.path)));
  const entryOf = (j: (typeof jobs)[number], b: Buffer, start: number, end: number) => { const e = j.type.fromXDR(b.subarray(start, end)); return e.liveEntry ?? e.initEntry ?? e.archivedEntry; };

  // 1. Every contract with the hash of its code, and what each code can do. Instead of a hash: a plain token has none, and some borrow the code of another contract.
  const own = [0, 1].map(() => new Map<string, { order: number; wasm: string; gone: boolean }>());
  const codes = new Map<string, Code>();
  await everyFile('contracts and codes', (j) => read(j, (b, start, end) => {
    const h = head(b, start);
    if (h?.type === DATA && b.compare(OWN_ENTRY, 0, 8, h.body + 36, h.body + 44) === 0) {
      const id = b.toString('latin1', h.body + 4, h.body + 36), before = own[j.list].get(id), v = h.body + 44; // 19: an instance, then 0 and the hash of its code, or 1 for a token
      if (!before || before.order > j.order) own[j.list].set(id, { order: j.order, gone: h.gone, wasm: h.gone ? '' : b.readUInt32BE(v + 4) === 0 ? b.toString('hex', v + 8, v + 40) : b.readUInt32BE(v + 4) === 1 ? 'token' : 'borrowed' });
    } else if (h?.type === CODE && !h.gone) {
      const { code } = entryOf(j, b, start, end).data.contractCode, hash = createHash('sha256').update(code).digest('hex');
      if (!codes.has(hash)) codes.set(hash, readCode(Buffer.from(code)));
    }
  }));
  const contracts = new Map<string, { archived: boolean; wasm: string }>();
  for (const [i, m] of own.entries()) for (const [id, x] of m) if (!x.gone && !contracts.has(id)) contracts.set(id, { archived: i === 1, wasm: x.wasm });
  const listed = new Set(FEED_LIST.map((f) => bin(f.address)));
  const prices = new Map([...contracts].filter(([id, x]) => !listed.has(id) && (codes.get(x.wasm)?.offers.length || x.wasm in OWN_NAMES)).map(([id, x]) => [id, x.wasm]));
  const targets = new Set([...listed, ...prices.keys()]);
  console.error(`${contracts.size} contracts, ${codes.size} codes, ${prices.size} price contracts`);

  // 2. Which entries have the address of a feed or a price contract in them.
  const hits = new Set<string>(), keyOf = (list: number, b: Buffer, start: number, end: number, body: number, gone: boolean, j: (typeof jobs)[number]) => {
    if (gone) return `${list} ${b.toString('latin1', body, end)}`;
    const d = entryOf(j, b, start, end).data.contractData;
    return `${list} ${Buffer.from(xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: d.contract, key: d.key, durability: d.durability })).toXDR()).toString('latin1', 4)}`;
  };
  const holders = new Set<string>(asked);
  await everyFile('addresses', (j) => read(j, (b, start, end) => {
    const h = head(b, start);
    if (h?.type !== DATA || h.gone) return;
    const id = b.toString('latin1', h.body + 4, h.body + 36);
    if ((contracts.get(id)?.wasm ?? 'token') === 'token' || !addressesIn(b, h.body + 36, end, targets).some((t) => t !== id)) return;
    hits.add(keyOf(j.list, b, start, end, h.body, false, j)); holders.add(id);
  }));
  const written = new Map([...codes].map(([hash, c]) => [hash, c.written.filter((a) => targets.has(bin(a)))]).filter(([, w]) => w.length) as [string, string[]][]);
  for (const [id, x] of contracts) if (written.has(x.wasm)) holders.add(id);
  console.error(`${hits.size} entries of ${holders.size} contracts`);

  // 3. The newest version of those entries, of the contracts' own entries and of their tokens, and until when they are paid.
  type Version = { order: number; entry: any | null };
  const newest = new Map<string, Version>(), balances = new Map<string, { order: number; holder: string; token: string; amount: string }>(), paid = new Map<string, { order: number; until: number }>();
  const wantTtl = new Map([...holders].map((id) => [createHash('sha256').update(Buffer.concat([u32(6, 1), Buffer.from(id, 'latin1'), OWN_ENTRY])).digest('binary'), id]));
  await everyFile('newest versions', (j) => read(j, (b, start, end) => {
    const h = head(b, start);
    if (!h) return;
    if (h.type === TTL && !h.gone) {
      const id = wantTtl.get(b.toString('latin1', h.body - 4, h.body + 28)), before = id ? paid.get(id) : undefined;
      if (id && (!before || before.order > j.order)) paid.set(id, { order: j.order, until: b.readUInt32BE(h.body + 28) });
    }
    if (h.type !== DATA) return;
    const id = b.toString('latin1', h.body + 4, h.body + 36), k = h.body + 36;
    if (holders.has(id)) {
      const key = keyOf(j.list, b, start, end, h.body, h.gone, j), before = newest.get(key);
      const isOwn = b.compare(OWN_ENTRY, 0, 8, k, k + 8) === 0;
      if ((isOwn || hits.has(key)) && (!before || before.order > j.order)) newest.set(key, { order: j.order, entry: h.gone ? null : entryOf(j, b, start, end) });
    }
    if (end - k > BALANCE.length + 32 && b.compare(BALANCE, 0, BALANCE.length, k, k + BALANCE.length) === 0) {
      const holder = b.toString('latin1', k + BALANCE.length, k + BALANCE.length + 32), key = `${j.list} ${id} ${holder}`, before = balances.get(key);
      if (!holders.has(holder) || (before && before.order < j.order)) return;
      const v: any = h.gone ? 0n : scValToNative(entryOf(j, b, start, end).data.contractData.val), n = typeof v === 'object' ? v?.amount : v;
      balances.set(key, { order: j.order, holder, token: id, amount: typeof n === 'bigint' ? `${n}` : '0' });
    }
  }));

  const kind = (k: string) => [...contracts.values()].filter((x) => x.wasm === k).length;
  const held: Record<string, Held> = {}, wanted = new Set([...targets].map(str));
  for (const id of holders) {
    const x = contracts.get(id);
    held[str(id)] = { archived: x?.archived ?? false, wasm: x?.wasm ?? null, written: 0, until: paid.get(id)?.until ?? null, places: (written.get(x?.wasm ?? '') ?? []).filter((a) => a !== str(id)).map((a) => [a, 'code']), tokens: [] };
  }
  for (const { entry } of newest.values()) {
    if (!entry) continue;
    const d = entry.data.contractData, id = String(scValToNative(xdr.ScVal.scvAddress(d.contract))), me = held[id];
    if (!me) continue;
    if (d.key.type === 'scvLedgerKeyContractInstance') {
      me.written = Number(entry.lastModifiedLedgerSeq);
      for (const m of d.val.instance.storage ?? []) me.places.push(...places({ [named(m.key)]: scValToNative(m.val) }, wanted), ...places({ [String(scValToNative(m.key))]: null }, wanted));
    } else me.places.push(...places({ [named(d.key)]: scValToNative(d.val) }, wanted), ...places({ [String(scValToNative(d.key))]: null }, wanted));
  }
  for (const [id, me] of Object.entries(held)) me.places = [...new Map(me.places.filter(([a]) => a !== id).map((p) => [p.join(' '), p])).values()];
  for (const { holder, token, amount } of balances.values()) if (amount !== '0') held[str(holder)].tokens.push([str(token), amount]);
  const keep = new Set([...Object.values(held).map((h) => h.wasm), ...prices.values()]);
  return {
    ledger: state.currentLedger, contracts_on_network: contracts.size, tokens_on_network: kind('token'), borrowed_on_network: kind('borrowed'), archived_on_network: [...contracts.values()].filter((x) => x.archived).length, codes_on_network: codes.size,
    prices: Object.fromEntries([...prices].map(([id, wasm]) => [str(id), wasm])), held, codes: Object.fromEntries([...codes].filter(([h]) => keep.has(h))),
  };
}
/** The first word of a key, without the addresses behind it. */
const named = (key: xdr.ScVal) => { const v: any = scValToNative(key); return String(Array.isArray(v) ? v[0] : v); };

// ---- the first write

/** The writes to a contract's own entry in one ledger, from the raw bytes: created there, or which ledger wrote it before. */
export function writeBefore(b: Buffer, id: string, seq: number): { created: boolean; before: number | null } {
  const entry = Buffer.concat([u32(6, 0, 1), Buffer.from(id, 'latin1'), OWN_ENTRY]); // behind: what kind of change (0 created, 1 updated, 3 before the change, 4 restored) and which ledger wrote it
  let created = false, before: number | null = null;
  for (let i = b.indexOf(entry); i >= 0; i = b.indexOf(entry, i + 1)) {
    const change = b.readUInt32BE(i - 8), written = b.readUInt32BE(i - 4);
    if (change === 0) created = true;
    if (change === 3 && written < seq) before = Math.min(before ?? written, written);
  }
  return { created, before };
}
async function firstWrite(id: string, last: number, stop: number): Promise<{ ledger: number; exact: boolean }> {
  for (let seq = last; ;) {
    const { created, before } = writeBefore(zstdDecompressSync(await liveLedgers(seq)), bin(id), seq);
    if (before === null || Date.now() > stop) return { ledger: seq, exact: created && before === null };
    seq = before;
  }
}

if (workerData?.reads === 'calls') await callWorker(workerData);
else if (import.meta.main) {
  const [dir = 'out/readers', days = '7', files] = process.argv.slice(2); // a number of files: a quick trial with the newest and smallest ones only
  mkdirSync(join(dir, 'state'), { recursive: true });
  const { currentLedger } = (await (await fetch(`${ARCHIVE}/.well-known/stellar-history.json`)).json()) as { currentLedger: number };
  const { total, range } = await allCalls(currentLedger - 100, Number(days));
  console.error(`${total.ledgers} ledgers, ${total.all} calls, ${new Date().toISOString()}`);
  // An outside call of `verify` or `price` at some other contract is no request to a feed. Which of the called contracts are feeds is known after the state files are read.
  const calls: Scan['asked'] = [], byKey = new Map<string, Scan['asked'][number]>();
  for (const [k, n] of total.asked) {
    const [from, to, fn, ok] = k.split(' '), key = `${from} ${to} ${fn}`, line = byKey.get(key) ?? [from, to, fn, 0, 0];
    line[ok === '1' ? 3 : 4] += n;
    if (!byKey.has(key)) { byKey.set(key, line); calls.push(line); }
  }
  const state = await scanState(join(dir, 'state'), new Set(calls.flatMap(([from]) => (from ? [bin(from)] : []))), files ? Number(files) : Infinity);
  // Only of contracts that may be readers: their code asks for a price, or they were seen asking.
  const seen = new Set(calls.map(([from]) => from)), todo = Object.entries(state.held).filter(([id, h]) => h.written && !h.archived && (seen.has(id) || (h.wasm && state.codes[h.wasm]?.asks.length)));
  console.error(`${Object.keys(state.held).length} contracts with an address, first writes of ${todo.length}`);
  const scan: Scan = {
    range, ledgers: total.ledgers, silent: total.silent, calls: total.all, used_on_network: total.used.size, ...state, asked: calls,
    other: [...total.other].map(([k, n]): [string, string, number] => { const [, to, fn] = k.split(' '); return [to, fn, n]; }).sort((a, b) => b[2] - a[2]).slice(0, 2000),
    used: Object.fromEntries([...total.used].map(([id, n]): [string, number] => [str(id), n]).filter(([id]) => id in state.held || id in state.prices)),
  };
  const save = () => writeFileSync(join(dir, 'scan.json'), JSON.stringify(scan));
  save();
  // Some write their own entry thousands of times. After 6 minutes for one of them or 60 for all, "not later than" has to do.
  const end = Date.now() + 60 * 60_000;
  await Promise.all(Array.from({ length: 16 }, async () => {
    for (let x; (x = todo.shift());) x[1].created = await firstWrite(x[0], x[1].written, Math.min(end, Date.now() + 6 * 60_000));
  }));
  save();
  console.error(`done, ${new Date().toISOString()}`);
}
