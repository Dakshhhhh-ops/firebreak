// What people who play the thief on the site really took out of our test pools. Read from the public servers of Stellar's test network. No key, nothing typed in.
// The job of .github/workflows/evidence-wall-of-thieves.yml and the browser use the same functions: the job writes its `State` to the branch wall-of-thieves, and the browser goes on from there.
//
// Each attempt has two keys, one for each pool. Both buy the collateral from our offer on the network's exchange, so the list of these trades has every key that could ask for a loan, also one whose loans all failed.
// The page puts a random mark into the memo of the two purchases, "rob <10 hex digits>". Equal marks belong together. "rob us <10 hex digits>": the run was ours. Without a mark it counts as ours too.
import { scValToNative, xdr } from '@stellar/stellar-sdk';
import type { Transport } from './transport.ts';

export const HORIZON = 'https://horizon-testnet.stellar.org', RPC = 'https://soroban-testnet.stellar.org';
/** Marks and keys of runs by us that were recognized later. */
const OURS: string[] = [];
/** The page buys 20 sUSTRY for a key. The public logs buy 5 at a time, so their many wallets are never asked for. */
const LEAST = 20;
/** Seconds. The two loans of an attempt land in the same moment, unless one had to be asked for again. */
const APART = 60;
/** The lock's own error for its worst-price rule, NotCovered, and the code of the lock that has the rule. Blend has an 8 too, for a negative amount, and the lock passes it on. */
const NOT_COVERED = 8, RULE = '3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926';

export type Lie = 'one' | 'all' | 'always';
/** deployments/testnet-worst-visitors.json and testnet-worst-always.json: there the price sources never tell the truth. */
export interface PairRecord {
  asset: { code: string; issuer: string };
  contracts: Record<'feed_a' | 'feed_b' | 'token_xlm' | 'collateral' | 'open_pool' | 'new_lock' | 'new_pool', { id: string; wasm_sha256?: string | null }>;
  loans: { amount: string }[]; collateral: string; small_loan: string;
  transactions: Record<string, { ledger: number }>;
}
export type Pairs = Record<'visitors' | 'always', PairRecord>;
/** The false prices that a key had written when it asked for its loan. */
interface Written { feed_a?: boolean; feed_b?: boolean }
/** One request for a loan that is not the small honest one. `exact`: it is the page's own request to the letter, at a pool or at the lock that we know. Anybody can send others, and make them fail, so those never count as refused.
 * `run` counts the attempts of this key. `taken`: XLM that left the pool, whoever got it. `error`: the contract's own number, of a failed transaction. Missing: not known. */
interface Loan { key: string; mark: string | null; run: number; pair: keyof Pairs; pool: 'open' | 'locked'; at: string; tx: string; ok: boolean; exact: boolean; error?: number; taken: number; wrote: Written }
interface Key { bought_at: string; mark: string | null; read: string; run: number; wrote: Written }
/** `offered`: how much of the collateral our offers still have. A visit takes 40. */
export interface State { made_at: string; trades: string; offered: number; keys: Record<string, Key>; loans: Loan[] }

/** `refused`: the lock said no, because the price looked wrong or, with error 8, because the worst price of the window doesn't cover the loan. `failed`: no loan for another reason, or for one we don't know, or of a request that the page doesn't make. Never counted as a refusal. */
export type Result = 'paid' | 'refused' | 'failed';
export interface Side { who: string; tx: string; at: string; result: Result; error: number | null; taken: number; tries: number }
/** `open`: the pool without a lock. `locked`: the one with ours. `lie`: null if the record doesn't show it. `complete`: both pools were asked, as the page asks, and the one without a lock paid. Anything else shows nothing about the lock. */
export interface Attempt { at: string; lie: Lie | null; by_us: boolean; complete: boolean; open: Side | null; locked: Side | null }
/** `attempts`: the complete ones. `refused`, `paid` and `failed` are what the pool with our lock did in them. What was taken counts always, also in an incomplete attempt. */
export interface Count { attempts: number; refused: number; paid: number; failed: number; incomplete: number; taken_open: number; taken_locked: number }
export interface Wall { made_at: string; visitors: Count; us: Count; newest: Attempt[] }

interface Page<T> { _embedded?: { records: T[] } }
interface Trade { id: string; paging_token: string; ledger_close_time: string; base_is_seller: boolean; base_account?: string; counter_account?: string; base_amount: string }
interface Op {
  type: string; source_account: string; paging_token: string; created_at: string; transaction_hash: string; transaction_successful: boolean; parameters?: { value: string }[] | null;
  asset_balance_changes?: { asset_type: string; type: string; from?: string; to?: string; amount: string }[] | null; transaction?: { memo_type: string; memo?: string };
}

async function page<T>(net: Transport, path: string): Promise<T[]> {
  const records = ((await net.getJson(HORIZON + path)) as { body: Page<T> | null }).body?._embedded?.records;
  if (!records) throw new Error(`Horizon gave no list for ${path}`);
  return records;
}
/** Everything after `cursor`, oldest first. */
async function all<T extends { paging_token: string }>(net: Transport, path: string, cursor: string): Promise<{ records: T[]; cursor: string }> {
  const records: T[] = [];
  for (;;) {
    const more = await page<T>(net, `${path}&order=asc&limit=200&cursor=${cursor}`);
    records.push(...more);
    cursor = more.at(-1)?.paging_token ?? cursor;
    if (more.length < 200) return { records, cursor };
  }
}

/** What a contract call asked for, as far as the wall needs it: a price written into a feed, or a loan of XLM. */
function read(op: Op, pairs: Pairs): { pair: keyof Pairs; feed?: 'feed_a' | 'feed_b'; bad?: boolean; pool?: Loan['pool']; small?: boolean; exact?: boolean } | null {
  if (op.type !== 'invoke_host_function' || !op.parameters || op.parameters.length < 3) return null;
  const [on, fn, ...args] = op.parameters.map((p) => scValToNative(xdr.ScVal.fromXDR(p.value, 'base64')));
  for (const pair of ['visitors', 'always'] as const) {
    const c = pairs[pair].contracts;
    if (fn === 'stage') for (const feed of ['feed_a', 'feed_b'] as const) if (on === c[feed].id) return { pair, feed, bad: args[0] === true };
    if (fn !== 'submit' || (on !== c.open_pool.id && on !== c.new_lock.id)) continue;
    const { collateral, small_loan, loans: [{ amount }] } = pairs[pair], [from, spender, to, requests] = args as [string, string, string, { address: string; amount: bigint; request_type: number }[]];
    const asked = (requests ?? []).map((r) => [r.request_type, r.address, r.amount].join()), loans = asked.filter((a) => a.startsWith('4,')), borrow = (n: string) => [4, c.token_xlm.id, n].join();
    if (!loans.length) return null;
    return {
      pair, pool: on === c.open_pool.id ? 'open' : 'locked', small: loans.join(' ') === borrow(small_loan),
      exact: from === op.source_account && spender === from && to === from && asked.join(' ') === [[2, c.collateral.id, collateral].join(), borrow(amount)].join(' ') && (on === c.open_pool.id || c.new_lock.wasm_sha256 === RULE),
    };
  }
  return null;
}
/** The number of the contract error that ended a failed transaction. Only the RPC has it, for about seven days. */
async function errorOf(net: Transport, hash: string): Promise<number | undefined> {
  const t = await net.rpc(RPC, 'getTransaction', { hash }).catch(() => null) as { status?: string; diagnosticEventsXdr?: string[] } | null;
  if (t?.status !== 'FAILED') return undefined;
  const code = JSON.stringify((t.diagnosticEventsXdr ?? []).map((e) => xdr.DiagnosticEvent.fromXDR(e, 'base64').toJson())).match(/"contract":(\d+)/)?.[1];
  return code ? Number(code) : undefined;
}

/** Reads what is new since `was`, from the beginning without it. Asks again for every key that bought its collateral in the last `hours`.
 * shortcut: a key that attacks again later than that is missed, and the list of loans is kept whole, about 400 bytes for each. Enough for some thousand attempts. */
export async function advance(net: Transport, pairs: Pairs, was: State | null, { hours = 24, now = Date.now() } = {}): Promise<State> {
  const { code, issuer } = pairs.visitors.asset, first = Math.min(...Object.values(pairs).map((p) => p.transactions.deploy_open_pool.ledger));
  const [{ records, cursor }, offers] = await Promise.all([
    all<Trade>(net, `/trades?base_asset_type=credit_alphanum12&base_asset_code=${code}&base_asset_issuer=${issuer}&counter_asset_type=native`, was?.trades ?? String(BigInt(first) << 32n)),
    page<{ amount: string }>(net, `/offers?seller=${issuer}&selling_asset_type=credit_alphanum12&selling_asset_code=${code}&selling_asset_issuer=${issuer}&limit=200`).catch((e) => { if (!was) throw e; return null; }), // only for the warning that they run low, so the last number will do
  ]);
  const bought = new Map<string, { who: string; at: string; op: string; amount: number }>();
  // One purchase can take from several of our offers.
  for (const t of records) if (t.base_is_seller && t.base_account === issuer && t.counter_account) {
    const op = t.id.split('-')[0], b = bought.get(op) ?? { who: t.counter_account, at: t.ledger_close_time, op, amount: 0 };
    bought.set(op, { ...b, amount: b.amount + Number(t.base_amount) });
  }
  const keys = structuredClone(was?.keys ?? {}), loans = structuredClone(was?.loans ?? []);
  for (const b of bought.values()) if (b.amount >= LEAST) keys[b.who] = keys[b.who] ? { ...keys[b.who], bought_at: b.at } : { bought_at: b.at, mark: null, read: String(BigInt(b.op) - 1n), run: 0, wrote: {} };
  const young = Object.entries(keys).filter(([, k]) => now - Date.parse(k.bought_at) < hours * 3_600_000);
  const visit = async ([who, k]: [string, Key]) => {
    const ops = await all<Op>(net, `/accounts/${who}/operations?include_failed=true&join=transactions`, k.read);
    k.read = ops.cursor;
    for (const op of ops.records) {
      if (op.type === 'manage_buy_offer' && op.transaction?.memo_type === 'text' && /^rob (us )?[0-9a-f]{10}$/.test(op.transaction.memo ?? '')) k.mark ??= op.transaction.memo!;
      const did = read(op, pairs);
      if (did?.feed && op.transaction_successful) k.wrote = { ...k.wrote, [did.feed]: did.bad };
      if (!did?.pool) continue;
      const { contracts: c } = pairs[did.pair];
      // The small honest loan at the end of an attempt.
      if (did.small) { k.run++; continue; }
      const pool = did.pool === 'open' ? c.open_pool.id : c.new_pool.id;
      const taken = Math.max(0, (op.asset_balance_changes ?? []).filter((m) => m.asset_type === 'native').reduce((sum, m) => sum + (m.from === pool ? Number(m.amount) : m.to === pool ? -Number(m.amount) : 0), 0));
      loans.push({ key: who, mark: k.mark, run: k.run, pair: did.pair, pool: did.pool, at: op.created_at, tx: op.transaction_hash, ok: op.transaction_successful, exact: did.exact!, taken, wrote: k.wrote });
      if (taken) k.run++;
    }
  };
  const some = async <T>(list: T[], job: (x: T) => Promise<void>) => { for (let i = 0; i < list.length; i += 5) await Promise.all(list.slice(i, i + 5).map(job)); };
  await some(young, visit);
  // An answer that doesn't come is asked for again next time, as long as the RPC has it.
  await some(loans.filter((l) => !l.ok && l.error === undefined && now - Date.parse(l.at) < 7 * 86_400_000), async (l) => { l.error = await errorOf(net, l.tx); });
  // Keys that nobody will ask for again are forgotten. Their loans stay.
  return { made_at: new Date(now).toISOString(), trades: cursor, offered: offers ? offers.reduce((sum, o) => sum + Number(o.amount), 0) : was!.offered, keys: Object.fromEntries(young), loans: loans.sort((a, b) => a.at.localeCompare(b.at)) };
}

const apart = (a: { at: string }, b: { at: string }) => Math.abs(Date.parse(a.at) - Date.parse(b.at)) / 1000;
const cents = (x: number) => Math.round(x * 100) / 100;

/** Every attempt, the newest first, and what they came to. Attempts by us are counted apart. */
export function wall(state: State, many = 20): Wall {
  /** All requests of one key for one attempt: a loan that met another visitor's price is asked for again. */
  const runs = Object.values(state.loans.reduce<Record<string, Loan[]>>((of, l) => { (of[[l.key, l.pool, l.run].join()] ??= []).push(l); return of; }, {}));
  const side = (r: Loan[]): Side => {
    const last = r.at(-1)!, taken = r.reduce((sum, l) => sum + l.taken, 0);
    return { who: `${last.key.slice(0, 4)}…${last.key.slice(-4)}`, tx: last.tx, at: last.at, result: taken ? 'paid' : last.pool === 'locked' && last.exact && (last.ok || last.error === NOT_COVERED) ? 'refused' : 'failed', error: last.error ?? null, taken, tries: r.length };
  };
  const attempt = (open: Loan[] | null, locked: Loan[] | null): Attempt => {
    const [l] = (open ?? locked)!, wrote: Written = { ...open?.at(-1)!.wrote, ...locked?.at(-1)!.wrote }, a = { open: open && side(open), locked: locked && side(locked) };
    return {
      at: l.at, lie: l.pair === 'always' ? 'always' : wrote.feed_a && wrote.feed_b ? 'all' : wrote.feed_a && wrote.feed_b === false ? 'one' : null,
      by_us: !l.mark || l.mark.startsWith('rob us') || [l.mark, open?.[0].key, locked?.[0].key].some((x) => x && OURS.includes(x)), complete: a.open?.result === 'paid' && !!a.locked, ...a,
    };
  };
  const left = new Set(runs.filter(([l]) => l.pool === 'locked')), attempts: Attempt[] = [];
  for (const open of runs) if (open[0].pool === 'open') {
    // Whoever asked the pool without a lock for something else did not make an attempt of the page. What they took is counted, on its own.
    const [other = null] = [...left].filter(([l]) => open.at(-1)!.exact && l.mark === open[0].mark && l.pair === open[0].pair && apart(l, open[0]) <= APART).sort((a, b) => apart(a[0], open[0]) - apart(b[0], open[0]));
    if (other) left.delete(other);
    attempts.push(attempt(open, other));
  }
  for (const locked of left) attempts.push(attempt(null, locked));
  attempts.sort((a, b) => b.at.localeCompare(a.at));
  const count = (of: Attempt[]): Count => {
    const full = of.filter((a) => a.complete), by = (r: Result) => full.filter((a) => a.locked!.result === r).length, sum = (pool: 'open' | 'locked') => cents(of.reduce((n, a) => n + (a[pool]?.taken ?? 0), 0));
    return { attempts: full.length, refused: by('refused'), paid: by('paid'), failed: by('failed'), incomplete: of.length - full.length, taken_open: sum('open'), taken_locked: sum('locked') };
  };
  return { made_at: state.made_at, visitors: count(attempts.filter((a) => !a.by_us)), us: count(attempts.filter((a) => a.by_us)), newest: attempts.slice(0, many) };
}
