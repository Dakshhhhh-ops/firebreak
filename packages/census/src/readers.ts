// npm run readers                       who reads a price feed on Stellar's main network: counts the saved list again, offline, in a second
// npm run readers -- make <scan.json>   makes the list out of a new round of src/readers-scan.ts, with prices from a public server
// The rules: readers/RULES.md. The result: docs/WHO-READS-PRICES.md.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { addr, Chain, MAINNET_RPC_BACKUP } from './chain.ts';
import { usablePrice } from './pool.ts';
import { ASKS, FEED_LIST, OFFERS, OWN_NAMES, type Code, type Scan } from './readers-scan.ts';
import { liveTransport } from './transport.ts';
import { xdr } from '@stellar/stellar-sdk';

const DIR = join(import.meta.dirname, '..', 'readers');
export const KINDS = ['lending pool', 'synthetic asset', 'vault', 'exchange', 'bets and futures', 'token sale', 'other', 'test contract', 'unknown', 'adapter'] as const;
export type Kind = (typeof KINDS)[number];

/** One contract. `code` numbers the different codes. `by`: found by what it stores (A), by what it did in the 7 days (B), or by both. */
export interface Reader {
  address: string; kind: Kind; feeds: number; companies: number; code: number; awake: boolean; used: boolean; by: 'A' | 'B' | 'AB';
  first_write: number; exact: boolean; // the ledger of its first write, or one that is not earlier
  since_change: boolean; // found only since change 1 of the rules
}
export interface Saved { read: Record<string, string | number>; apart: Record<string, number>; reach: Record<string, number>; money: Record<string, number>; checks: Record<string, number>; missed_by_storage: Record<string, number>; readers: Reader[] }
/** The kinds that we set by hand: the first 8 letters of the code's hash, the kind, and what it is where the kind says too little. */
const CORRECTED: Record<string, [Kind, string?]> = JSON.parse(readFileSync(join(DIR, 'kinds.json'), 'utf8'));

/** The kind by the names of a code's functions, in the order that RULES.md gives. */
export function kindOf(functions: string[], repo: string | null): Kind {
  const has = (...words: (string | RegExp)[]) => words.every((w) => functions.some((f) => (typeof w === 'string' ? f === w : w.test(f))));
  if (has(/cdp|trove|synth/)) return 'synthetic asset';
  if (has(/borrow/) || has(/liquidat/) || has('submit', 'get_reserve') || has('submit', 'set_reserve')) return 'lending pool';
  if (has(/position|market|bet(_|$)|settle|round|option/)) return 'bets and futures';
  if (has(/^deposit/, /^withdraw|^redeem/) && has(/share|strateg|rebalance|invest|total_assets/)) return 'vault';
  if (has(/swap/)) return 'exchange';
  if (has(/mock|test|example|demo|hello/) || /mock|test|example|demo|hello/.test(repo ?? '')) return 'test contract';
  return 'unknown';
}

/** Which feeds each contract reaches, over any number of adapters. */
export function reaches(edges: Map<string, Set<string>>, feeds: Set<string>, prices: Set<string>) {
  const known = new Map<string, Set<string>>();
  return function of(id: string): Set<string> {
    if (known.has(id)) return known.get(id)!;
    const out = new Set<string>(), seen = new Set([id]), todo = [id];
    for (let x; (x = todo.pop());) for (const to of edges.get(x) ?? []) {
      if (feeds.has(to)) out.add(to);
      else if (prices.has(to) && !seen.has(to)) { seen.add(to); todo.push(to); }
    }
    known.set(id, out);
    return out;
  };
}

const CHECKER = 'CAKA3NBYPC6OBEUEGNIYGNYG3ES2GPQK736B5SR7ASGUXRDAKXI2JCQI'; // Chainlink's, asked with `verify`
const FIRST_ROUND = new Set(OFFERS);

/** Every reader and adapter of one round, by the rules. `corrected` are the kinds that we set by hand, by the first 8 letters of the code's hash. */
export function find(scan: Pick<Scan, 'asked' | 'held' | 'prices' | 'codes' | 'used' | 'ledger'>, corrected = CORRECTED, feedList = FEED_LIST) {
  const feeds = new Set(feedList.map((f) => f.address)), company = new Map(feedList.map((f) => [f.address, f.operator]));
  const code = (id: string): Code | undefined => scan.codes[scan.held[id]?.wasm ?? scan.prices[id] ?? ''];
  // Which names count as asking this contract for a price: of an adapter only those that it has.
  const names = (to: string) => (to === CHECKER ? ['verify'] : scan.prices[to] ? [...ASKS, ...(OWN_NAMES[scan.prices[to]] ?? [])].filter((n) => scan.codes[scan.prices[to]].functions.includes(n)) : ASKS);
  const build = (priceContracts: Set<string>) => {
    const a = new Map<string, Set<string>>(), b = new Map<string, Set<string>>(), both = new Map<string, Set<string>>();
    const put = (m: Map<string, Set<string>>, from: string, to: string) => m.set(from, (m.get(from) ?? new Set()).add(to));
    for (const [from, h] of Object.entries(scan.held)) for (const [to] of h.places) if (feeds.has(to) || priceContracts.has(to)) { put(a, from, to); put(both, from, to); }
    for (const [from, to, fn, worked] of scan.asked) if (from && worked && names(to).includes(fn) && (feeds.has(to) || priceContracts.has(to))) { put(b, from, to); put(both, from, to); }
    return { a, b, both, of: reaches(both, feeds, priceContracts) };
  };
  const priceContracts = new Set(Object.keys(scan.prices)), now = build(priceContracts);
  // The rules as they were before change 1: only adapters with the usual names, and `lastprice` only as a number in the code. The second part can't be told from this file, so only the first is counted.
  const before = build(new Set(Object.keys(scan.prices).filter((id) => scan.codes[scan.prices[id]]?.offers.some((f) => FIRST_ROUND.has(f)))));
  const reachesFeed = (x: typeof now, m: Map<string, Set<string>>, id: string) => [...(m.get(id) ?? [])].some((to) => feeds.has(to) || x.of(to).size > 0);
  const asks = (id: string) => { const c = code(id), to = [...(now.a.get(id) ?? [])].filter((t) => feeds.has(t) || now.of(t).size > 0); return !!c && to.some((t) => names(t).some((n) => c.asks.includes(n))); };

  const readers: (Omit<Reader, 'code'> & { wasm: string })[] = [], silent: string[] = [], own: string[] = [];
  for (const id of new Set([...now.both.keys()])) {
    if (feeds.has(id) || !scan.held[id]) continue;
    const h = scan.held[id], adapter = priceContracts.has(id), stores = reachesFeed(now, now.a, id), asked = reachesFeed(now, now.b, id);
    if (!stores && !asked) { if (!adapter) own.push(id); continue; }
    if (!adapter && !asked && !asks(id)) { silent.push(id); continue; }
    const got = now.of(id), wasm = h.wasm!;
    readers.push({
      address: id, wasm, kind: adapter ? 'adapter' : corrected[wasm.slice(0, 8)]?.[0] ?? kindOf(code(id)!.functions, code(id)!.repo),
      feeds: got.size, companies: new Set([...got].map((f) => company.get(f))).size, awake: !h.archived && (h.until ?? 0) >= scan.ledger, used: (scan.used[id] ?? 0) > 0,
      by: stores && (adapter || asks(id)) ? (asked ? 'AB' : 'A') : 'B', first_write: h.created?.ledger ?? h.written, exact: h.created?.exact ?? false,
      since_change: before.of(id).size === 0,
    });
  }
  return { readers, silent, own, edges: now.both };
}

// ---- the count

export function total(readers: Reader[]) {
  const n = (f: (r: Reader) => boolean) => readers.filter(f).length;
  return { contracts: readers.length, codes: new Set(readers.map((r) => r.code)).size, used: n((r) => r.used), one_company: n((r) => r.companies === 1), one_feed: n((r) => r.feeds === 1) };
}

/** The table of the page. */
export function table(saved: Saved): string {
  const awake = saved.readers.filter((r) => r.awake && r.kind !== 'adapter');
  const row = (name: string, list: Reader[]) => { const t = total(list); return `| ${name} | ${t.contracts} | ${t.codes} | ${t.used} | ${t.one_company} | ${t.one_feed} |`; };
  return [
    '| Kind | Contracts | Different codes | Used in the 7 days | Prices of one company only | One feed contract only |', '|---|---:|---:|---:|---:|---:|',
    ...KINDS.filter((k) => awake.some((r) => r.kind === k)).map((k) => row(k, awake.filter((r) => r.kind === k))),
    row('**All**', awake), row('Adapters, counted apart', saved.readers.filter((r) => r.awake && r.kind === 'adapter')),
  ].join('\n');
}

// ---- making the saved list

const DEX_FEED = 'CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M'; // Reflector's prices of tokens on Stellar, in USDC

async function make(file: string) {
  const scan: Scan = JSON.parse(readFileSync(file, 'utf8')), found = find(scan);
  const awake = found.readers.filter((r) => r.awake && r.kind !== 'adapter');

  // Money: only whether the tokens are worth more than $1. One request after the other, at a public server.
  const c = new Chain(liveTransport(), MAINNET_RPC_BACKUP), now = Date.now() / 1000, price = new Map<string, number | null>();
  const decimals = await c.call(DEX_FEED, 'decimals');
  if (!decimals.ok) throw new Error(decimals.error);
  for (const token of new Set(awake.flatMap((r) => scan.held[r.address].tokens.map(([t]) => t)))) {
    const quote = await c.call(DEX_FEED, 'lastprice', xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Stellar'), addr(token)])), own = await c.call(token, 'decimals');
    const p = quote.ok ? usablePrice(quote.value, Number(decimals.value), now) : null;
    price.set(token, p !== null && own.ok ? p / 10 ** Number(own.value) : null);
  }
  const worth = awake.map((r) => {
    const tokens = scan.held[r.address].tokens;
    return tokens.reduce((sum, [t, n]) => sum + Number(n) * (price.get(t) ?? 0), 0) > 1 ? 'more than $1' : tokens.some(([t]) => price.get(t) === null) ? 'only tokens without a price' : tokens.length ? 'less than $1' : 'nothing';
  });

  const rich = awake.filter((_, i) => worth[i] === 'more than $1');

  // A check of its own: in the reader's code, or in an adapter on the way to the feed.
  const words = (id: string): string[] => {
    const all = new Set<string>(), seen = new Set([id]), todo = [id];
    for (let x; (x = todo.pop());) {
      for (const w of scan.codes[scan.held[x]?.wasm ?? scan.prices[x] ?? '']?.checks ?? ['?']) all.add(w);
      for (const to of found.edges.get(x) ?? []) if (scan.prices[to] && !seen.has(to)) { seen.add(to); todo.push(to); }
    }
    return [...all];
  };
  const signs = awake.map((r) => { const w = words(r.address); return w.some((x) => x !== '?' && x !== 'threshold') ? 'a sign' : w.includes('threshold') ? 'only the word threshold, which often means a limit for loans' : w.includes('?') ? "couldn't tell" : 'no sign'; });

  const company = new Map(FEED_LIST.map((f) => [f.address, f.operator])), of = reaches(found.edges, new Set(company.keys()), new Set(Object.keys(scan.prices)));
  const count = (list: string[]) => { const m: Record<string, number> = {}; for (const x of list) m[x] = (m[x] ?? 0) + 1; return m; };
  const codes = [...new Set(found.readers.map((r) => r.wasm))].sort(), order = (r: { kind: Kind; awake: boolean }) => (r.awake ? 0 : 100) + KINDS.indexOf(r.kind);
  const alive = (id: string) => !scan.held[id].archived && (scan.held[id].until ?? 0) >= scan.ledger;
  const asked = found.readers.filter((r) => r.kind !== 'adapter' && r.by !== 'A');
  const saved: Saved = {
    read: {
      from: scan.range.from, to: scan.range.to, first_ledger: scan.range.first, last_ledger: scan.range.last, ledgers: scan.ledgers, calls: scan.calls, state_of_ledger: scan.ledger,
      contracts_on_network: scan.contracts_on_network, tokens_on_network: scan.tokens_on_network, archived_on_network: scan.archived_on_network, codes_on_network: scan.codes_on_network, used_on_network: scan.used_on_network, feeds_on_our_list: FEED_LIST.length,
    },
    apart: {
      'hold an address, no request seen': found.silent.length, 'of them awake': found.silent.filter(alive).length,
      'read only prices that come from no feed on our list': found.own.length, 'of those awake': found.own.filter(alive).length,
    },
    reach: count(awake.flatMap((r) => [...new Set([...of(r.address)].map((f) => company.get(f)!))])), money: { ...count(worth), 'more than $1, and used in the 7 days': rich.filter((r) => r.used).length, 'those with prices of one company only': rich.filter((r) => r.used && r.companies === 1).length }, checks: count(signs), missed_by_storage: { asked_in_the_7_days: asked.length, not_found_by_storage: asked.filter((r) => r.by === 'B').length },
    readers: found.readers.map(({ wasm, ...r }) => ({ ...r, code: codes.indexOf(wasm) + 1 })).sort((a, b) => order(a) - order(b) || a.code - b.code || (a.address < b.address ? -1 : 1)),
  };
  const { readers, ...rest } = saved;
  writeFileSync(SAVED, `${JSON.stringify(rest, null, 1).slice(0, -2)},\n "readers": [\n${readers.map((r) => `  ${JSON.stringify(r)}`).join(',\n')}\n ]\n}\n`);
  console.log([...price].filter(([, p]) => p === null).map(([t]) => `no price: ${t}`).join('\n'));
}

export const SAVED = join(DIR, 'results.json');

if (process.argv[1] === import.meta.filename) {
  if (process.argv[2] === 'make') await make(process.argv[3]);
  const saved: Saved = JSON.parse(readFileSync(SAVED, 'utf8')), all = saved.readers.filter((r) => r.kind !== 'adapter'), asleep = all.filter((r) => !r.awake);
  console.log(`From ${saved.read.from} to ${saved.read.to}, ledger ${saved.read.state_of_ledger}\n\n${table(saved)}\n`);
  console.log(`Asleep: ${asleep.length} contracts of ${new Set(asleep.map((r) => r.code)).size} codes, and ${saved.readers.filter((r) => !r.awake && r.kind === 'adapter').length} adapters`);
  const awake = all.filter((r) => r.awake);
  console.log(`Of the ${awake.length} awake ones: ${awake.filter((r) => r.by === 'B').length} seen only because they asked, ${awake.filter((r) => r.since_change).length} only since change 1 of the rules, at least ${awake.filter((r) => r.exact && r.first_write > 65_250_000).length} created since 1 November 2026`);
  for (const k of ['apart', 'reach', 'money', 'checks', 'missed_by_storage'] as const) console.log(k, saved[k]);
}
