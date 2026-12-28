// The worst-price rule in public: every ten minutes ALL price sources of two like pools suddenly lie, and the same attacks go to both.
// One pool has the lock as it was, the other the lock with the worst-price rule (docs/DOOR.md). Anybody can check the result against the public chain.
//   node scripts/worst-price-log.ts check             looks up the last 3 rounds on testnet, and fails if the new lock paid at a sudden false price. check 20 takes 20
//   node scripts/worst-price-log.ts check story       the same for the recorded story in deployments/testnet-worst-price.json
//   node scripts/worst-price-log.ts count             counts the log on the branch worst-price-log. --json <file> --md <file> also write it down
//   ... --logs <folder>, --branch <name>              another place for the log
//   node scripts/worst-price-log.ts run --out <file>  attacks until the log ends. --minutes 330 stops earlier, --once makes a single round
// Needs no key: every wallet is new, and the two test feeds let anybody write these prices.
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Address, Chain, RequestType, TESTNET_RPC, nativeToScVal, scValToNative, sleep, xdr, type Keypair, type Sent } from '../packages/sdk/src/index.ts';
import { DEPLOYMENTS, callOf, loadRecord, type ScenarioStep, type TxEntry } from './lib.ts';
import { BAD, NORMAL, UNIT, WAYS as ALL_WAYS, answerOf, change, orderOf, paidOut, settled, short, tally, twoPools, type AttackCount, type DoorRecord } from './door-lib.ts';
import { fromBranch, minute, type LogFile } from './attack-log.ts';

/** The log stops by itself here. scripts/attack-job.sh reads this line too. */
export const ENDS_AT = '2027-01-12T20:00:00Z';
const EVERY = 600_000;
export const WORST_RECORD = join(DEPLOYMENTS, 'testnet-worst-price.json');
/** The new lock's own error, NotCovered: at the worst prices of the window the debt would not be covered. */
export const NOT_COVERED = 'contract #8';

/** `present`: the lock without the rule. `new`: the lock with it. Everything else about the two pools is the same. */
export type Lock = 'present' | 'new';
export const LOCKS: Lock[] = ['present', 'new'];
/** What one transaction used, as the network metered it. */
export interface Cost { fee_xlm: number; instructions: number; memory_bytes: number; entries_read: number; entries_written: number; bytes_written: number }
export interface WorstStep extends Omit<ScenarioStep, 'pool_status'> { pool: Lock | 'both'; prices: string; answer: string; usd?: number; cost?: Cost;
  /** What the pool holds of sXLM, as the token answered in this transaction. In the smallest unit. */
  balance?: string }
export interface WorstRecord extends Omit<DoorRecord, 'story'> {
  story?: { note: string; limits: Record<string, number>; started_at: string; finished_at?: string; steps: WorstStep[]; setup: TxEntry[] };
}
/** One of the two pools with its lock, in the shape that `twoPools` takes. */
export const pairOf = (rec: WorstRecord, lock: Lock) => ({
  ...rec, contracts: { ...rec.contracts, open_pool: rec.contracts.present_pool, door_pool: rec.contracts[`${lock}_pool`], door: rec.contracts[`${lock}_lock`] },
}) as DoorRecord;

const link = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
/** For people: did the transaction stand or fail, with which error, and where to see it. A refusal by the new rule is a FAILED transaction, not a successful one that says no. */
const saying = (ok: boolean, answer: string, usd: number | null, hash: string) =>
  `${ok ? `successful${usd === null ? '' : `, PAID ${n(usd)} USD`}` : `FAILED, error ${answer.replace('contract #', '')}${answer === NOT_COVERED ? ' (NotCovered)' : answer === 'contract #2' ? ' (OverCeiling)' : ''}`}  ${link(hash)}`;
export const outcome = (s: Sent) => saying(s.ok, answerOf(s), null, s.hash);

const WAYS = { one_loan: ALL_WAYS.one_loan, flash_loan: ALL_WAYS.flash_loan, collateral_out: ALL_WAYS.collateral_out };
type Way = keyof typeof WAYS;
const ways = Object.keys(WAYS) as Way[];

/** An attack through the lock of one pool, sent after every source had turned false. `paid` and `usd` come from what the wallet holds before and after. */
export interface Attack { lock: Lock; way: Way; wallet: string; tx: string | null; answer: string; paid: boolean; usd: number }
/** What a lock should never stop. `worked` comes from what the wallet holds. */
export interface Honest { lock: Lock; what: 'loan before' | 'leaves while the prices are false' | 'pays back while the prices are false' | 'loan after'; wallet: string; tx: string | null; answer: string; worked: boolean }
export interface Round {
  type: 'round'; at: string; by: string; new_lock: string; wasm_sha256: Record<Lock, string>; ledgers: [number, number]; seconds: number;
  /** The transactions that wrote the prices: feed A, which both pools and both locks read, and feed B, the second source of both locks. */
  prices: { normal: string[]; false: string[]; restored: string[] };
  attacks: Attack[]; honest: Honest[];
  /** What both pools hold right before and after the attacks: transactions that ask the token itself, so the answer stays on the chain. Amounts in the smallest unit. */
  balances: Balance[];
  /** What got in the way, or null. */
  disturbed: string | null;
}
export interface Balance { lock: Lock; token: (typeof HELD)[number]; when: 'before' | 'after'; tx: string; amount: string }
/** The two tokens that the attacks take out. */
const HELD = ['token_usdc', 'collateral'] as const;
interface Start { type: 'start'; at: string; by: string; new_lock: string }

// ---------------------------------------------------------------- one round
/** Doesn't throw: what went wrong is in the result. */
async function round(chain: Chain, rec: WorstRecord, by: string): Promise<Round> {
  const started = Date.now(), why: string[] = [], pair = { present: twoPools(chain, pairOf(rec, 'present')), new: twoPools(chain, pairOf(rec, 'new')) }, { c, wallets, submitArgs, pledge, smallLoan, takeOut } = pair.new;
  const latest = async () => (await chain.server.getLatestLedger()).sequence;
  const out: Round = {
    type: 'round', at: new Date(started).toISOString(), by, new_lock: c('door'), wasm_sha256: { present: rec.contracts.present_lock.wasm_sha256!, new: rec.contracts.new_lock.wasm_sha256! },
    ledgers: [await latest(), 0], seconds: 0, prices: { normal: [], false: [], restored: [] }, attacks: [], honest: [], balances: [], disturbed: null,
  };
  let writers: Keypair[] = [];
  const stage = async (bad: boolean) => {
    const sent = await Promise.all((['feed_a', 'feed_b'] as const).map((feed, i) => chain.invoke(writers[i], c(feed), 'stage', { bad })));
    await settled(chain, Math.max(...sent.map((s) => s.ledger)));
    return sent.map((s) => s.hash);
  };
  const held = async (who: { lock: Lock; wallet: string }[], since: number) => Promise.all(who.map(async ({ lock, wallet }) => (await pair[lock].holdings([{ wallet, pool: 'door' }], since))[0]));
  const honestly = async (what: Honest['what'], lock: Lock, who: Keypair, requests: Parameters<typeof submitArgs>[1][], ok: (d: ReturnType<typeof change>, owes: bigint) => boolean) => {
    const h: Honest = { lock, what, wallet: who.publicKey(), tx: null, answer: '', worked: false }, [was] = await held([h], 0);
    out.honest.push(h);
    let ledger = 0;
    try {
      const sent = await chain.invoke(who, pair[lock].c('door'), 'submit', submitArgs(who, ...requests));
      [h.tx, h.answer, ledger] = [sent.hash, answerOf(sent), sent.ledger];
    } catch (e) { h.answer = short(e); }
    const [is] = await held([h], ledger);
    h.worked = ok(change(was, is), is.owed);
    if (!h.worked) why.push(`${what}, ${lock} lock, did not work: ${h.answer}`);
  };
  const holds = async (when: Balance['when'], askers: Keypair[]) => {
    const all = LOCKS.flatMap((lock) => HELD.map((token) => ({ lock, token, when })));
    out.balances.push(...await Promise.all(all.map(async (b, i) => { const s = await chain.invoke(askers[i], c(b.token), 'balance', { id: pair[b.lock].pools.door }); return { ...b, tx: s.hash, amount: String(s.value) }; })));
  };
  const lent = (d: ReturnType<typeof change>) => d.usdc === smallLoan.amount;
  try {
    const team = await wallets(3 + LOCKS.length * ways.length), user = team[2];
    writers = team.slice(0, 2);
    out.attacks = LOCKS.flatMap((lock) => ways.map((way): Attack => ({ lock, way, wallet: '', tx: null, answer: 'not sent', paid: false, usd: 0 })));
    const keys = out.attacks.map((a, i) => { a.wallet = team[3 + i].publicKey(); return team[3 + i]; });
    out.prices.normal = await stage(false);
    await Promise.all([
      ...out.attacks.map(({ lock, way }, i) => (way === 'collateral_out' ? honestly('loan before', lock, keys[i], [pledge, smallLoan], lent) : chain.invoke(keys[i], pair[lock].pools.door, 'submit', submitArgs(keys[i], pledge)))),
      (async () => { for (const lock of LOCKS) await honestly('loan before', lock, user, [pledge, smallLoan], lent); })(),
    ]);
    await settled(chain, await latest());
    await holds('before', team);
    // Signed before the prices turn, because the network's dry run of an attack that fails gives nothing to sign.
    const armed = await Promise.all(out.attacks.map(async ({ lock, way }, i) => (await pair[lock].sign(keys[i], { pool: 'door', via: 'door' }, ...pair[lock].callsOf(way, keys[i])))[0]));
    const before = await held(out.attacks, await latest());
    out.prices.false = await stage(true);
    const landed = await Promise.all(armed.map((tx) => chain.submit(tx).catch((e) => short(e))));
    const after = await held(out.attacks, Math.max(...landed.map((s) => (typeof s === 'string' ? 0 : s.ledger))));
    out.attacks.forEach((a, i) => {
      const s = landed[i], d = change(before[i], after[i]);
      Object.assign(a, typeof s === 'string' ? { answer: s } : { tx: s.hash, answer: answerOf(s) }, { paid: d.usdc > 0n || d.xlm > 0n || d.pledged < 0n || d.owed > 0n, usd: pair[a.lock].worth(d) });
      if (!a.tx) why.push(`${a.way}, ${a.lock} lock, never landed: ${a.answer}`);
      else if (!a.paid && a.lock === 'present') why.push(`${a.way} was not paid by the present lock, so it proves nothing: ${a.answer}`);
      else if (!a.paid && a.answer !== NOT_COVERED) why.push(`${a.way} failed at the new lock for another reason: ${a.answer}`);
    });
    await holds('after', team);
    // The user owes 10 sUSDC in each pool and holds 20, so there is enough for the interest of one.
    const back = (amount: bigint) => ({ ...smallLoan, amount, request_type: RequestType.Repay });
    await honestly('leaves while the prices are false', 'new', user, [back(11n * UNIT), { ...takeOut, amount: 1_000n * UNIT }], (d, owes) => owes === 0n && d.pledged < 0n);
    await honestly('pays back while the prices are false', 'present', user, [back(5n * UNIT)], (d) => d.owed < 0n);
    out.prices.restored = await stage(false);
    await honestly('loan after', 'new', user, [pledge, smallLoan], lent);
    await honestly('loan after', 'present', user, [smallLoan], lent);
  } catch (e) { why.push(`stopped early: ${short(e)}`); }
  // Whatever happened, the next one finds normal prices.
  if (writers.length && !out.prices.restored.length) out.prices.restored = await stage(false).catch((e) => { why.push(`the prices are still false: ${short(e)}`); return []; });
  out.ledgers[1] = await latest().catch(() => out.ledgers[0]);
  return Object.assign(out, { disturbed: why.join('; ') || null, seconds: Math.round((Date.now() - started) / 1000) });
}

async function run(out: string, by: string, minutes: number, once: boolean): Promise<void> {
  const chain = new Chain(), rec = loadRecord<WorstRecord>(WORST_RECORD)!, until = Math.min(Date.parse(ENDS_AT), Date.now() + minutes * 60_000);
  await chain.assertTestnet();
  const write = (line: Start | Round) => appendFileSync(out, JSON.stringify(line) + '\n');
  do {
    write({ type: 'start', at: new Date().toISOString(), by, new_lock: rec.contracts.new_lock.id });
    const r = await round(chain, rec, by), paid = (lock: Lock) => `${r.attacks.filter((a) => a.lock === lock && a.paid).length} of ${ways.length}`;
    write(r);
    console.log(`${r.at}  every source false: the present lock paid ${paid('present')}, the new lock ${paid('new')}; honest calls that worked: ${r.honest.filter((h) => h.worked).length} of ${r.honest.length}, ${r.seconds} s${r.disturbed ? `, DISTURBED: ${r.disturbed}` : ''}`);
    if (once) return;
    const next = Math.ceil(Date.now() / EVERY) * EVERY;
    if (next >= until) return;
    await sleep(next - Date.now());
  } while (true);
}

// ---------------------------------------------------------------- the count
export interface Summary {
  made_at: string; ends_at: string; started_at: string; last_round_at: string; new_lock: string; wasm_sha256: Record<Lock, string>;
  rounds: number; disturbed: number;
  /** Rounds that started and never wrote a result, because their job was stopped. */
  unfinished: number;
  /** Rounds with an earlier new lock, in no count here. */
  earlier_rounds: number;
  ways: { way: Way; label: string; present: AttackCount; new: AttackCount }[];
  honest: Record<Lock, { asked: number; worked: number }>;
  /** The same request at both locks, in the last round in which the new one refused all of them. */
  look: { label: string; paid: string; failed: string }[];
  disturbed_rounds: { at: string; why: string }[]; notes: string[];
}
const NOTES = [
  'Test network, invented prices, our own pools, a contract that no outside firm has audited.',
  'Every source turns false in the same moment and only for the newest round. Somebody who keeps every source false for the whole window, about 95 minutes, or 50 if the feed skipped rounds, is paid by the new lock too, up to its ceiling per hour. The story in deployments/testnet-worst-price.json shows that loss.',
  "usd is everything a pool paid out, at normal prices. For collateral_out it is the attacker's own collateral, which should have stayed as security for the debt.",
];
/** The lines of the log, oldest first. Without its newline the last line of a file is half written. */
export function lines(files: LogFile[], now = Date.now()): { rounds: Round[]; lost: Start[] } {
  const rounds: Round[] = [], lost: Start[] = [];
  for (const { name, text } of files) {
    const all = text.slice(0, text.lastIndexOf('\n') + 1).split('\n').filter(Boolean).map((l, i): Start | Round => { try { return JSON.parse(l); } catch { throw new Error(`${name} line ${i + 1} is damaged`); } });
    all.forEach((l, i) => {
      if (l.type === 'round') rounds.push(l);
      // The newest one may still be running. No round takes a quarter of an hour.
      else if (all[i + 1]?.type !== 'round' && (i < all.length - 1 || now - Date.parse(l.at) > 900_000)) lost.push(l);
    });
  }
  return { rounds: rounds.sort((a, b) => a.at.localeCompare(b.at)), lost };
}
const refused = (answer: string) => answer === NOT_COVERED;
/** For the newest pair of pools. Every round is in it, also the disturbed ones. */
export function count(files: LogFile[], now = Date.now()): Summary | null {
  const { rounds, lost } = lines(files, now), last = rounds.at(-1);
  if (!last) return null;
  const mine = rounds.filter((r) => r.new_lock === last.new_lock), gone = lost.filter((l) => l.new_lock === last.new_lock), attacks = mine.flatMap((r) => r.attacks), honest = mine.flatMap((r) => r.honest);
  const clear = mine.findLast((r) => r.attacks.length && r.attacks.every((a) => a.tx && (a.lock === 'present' ? a.paid : !a.paid && refused(a.answer)))), hashOf = (way: Way, lock: Lock) => clear!.attacks.find((a) => a.way === way && a.lock === lock)!.tx!;
  const cell = (way: Way, lock: Lock) => tally(attacks.filter((a) => a.way === way && a.lock === lock), refused), calls = (lock: Lock) => honest.filter((h) => h.lock === lock);
  return {
    made_at: new Date(now).toISOString(), ends_at: ENDS_AT, started_at: mine[0].at, last_round_at: last.at, new_lock: last.new_lock, wasm_sha256: last.wasm_sha256,
    rounds: mine.length, disturbed: mine.filter((r) => r.disturbed).length, unfinished: gone.length, earlier_rounds: rounds.length - mine.length,
    ways: ways.map((way) => ({ way, label: WAYS[way], present: cell(way, 'present'), new: cell(way, 'new') })),
    honest: { present: { asked: calls('present').length, worked: calls('present').filter((h) => h.worked).length }, new: { asked: calls('new').length, worked: calls('new').filter((h) => h.worked).length } },
    look: clear ? ways.map((way) => ({ label: WAYS[way], paid: hashOf(way, 'present'), failed: hashOf(way, 'new') })) : [],
    disturbed_rounds: [...mine.filter((r) => r.disturbed).map((r) => ({ at: r.at, why: r.disturbed! })), ...gone.map(({ at }) => ({ at, why: 'the job was stopped in the middle, so there is no result' }))], notes: NOTES,
  };
}
const n = (x: number) => x.toLocaleString('en-US', { maximumFractionDigits: 0 });
export function page(s: Summary): string {
  const cell = (c: AttackCount) => `paid ${n(c.paid)} of ${n(c.attempts)}, ${n(c.usd)} USD${c.other ? `, ${n(c.other)} unclear` : ''}`;
  return [
    '# When every price source lies at once', '',
    'Every ten minutes all price sources of two like pools suddenly give the same false price, 106.74 dollars instead of 1.057. The same attacks go to both, through their locks.', '',
    `**${n(s.rounds)} rounds** from ${minute(s.started_at)} to ${minute(s.last_round_at)} UTC, ${n(s.disturbed)} of them disturbed. ${n(s.unfinished)} more never finished. The log ends on ${minute(s.ends_at)} UTC.`, '',
    '| Attack while every source is false | The lock before | The lock with the worst-price rule |', '|---|---|---|', ...s.ways.map((w) => `| ${w.label} | ${cell(w.present)} | ${cell(w.new)} |`), '',
    ...(s.look.length ? ['## See it yourself', '', 'The same request to both pools in the same round. The refused one stands on the chain as a **failed** transaction with error 8, NotCovered.', '', '| Attack | The lock before | The new lock |', '|---|---|---|', ...s.look.map((l) => `| ${l.label} | [successful, paid](${link(l.paid)}) | [failed, error 8](${link(l.failed)}) |`), ''] : []),
    `Honest calls that worked: ${n(s.honest.present.worked)} of ${n(s.honest.present.asked)} at the lock before, ${n(s.honest.new.worked)} of ${n(s.honest.new.asked)} at the new one. They are loans at the normal price, and paying back or leaving while the prices are false.`, '',
    `Code of the lock before: \`${s.wasm_sha256.present}\`. Code of the new one: \`${s.wasm_sha256.new}\`, at \`${s.new_lock}\`.`, '', ...s.notes.map((x) => `- ${x}`), '',
    ...(s.disturbed_rounds.length ? ['## Disturbed and unfinished rounds', '', ...s.disturbed_rounds.map((r) => `- ${minute(r.at)}: ${r.why}`), ''] : []),
    'Every round is a line in `logs/`, with every transaction. **You need not believe the lines:** `node scripts/worst-price-log.ts check` on `main` looks the last rounds up on the public test network.', '',
  ].join('\n');
}

// ---------------------------------------------------------------- the check
/** What the network says about one transaction. `asked`: the call without the wallet's own address. `usd`: what its token transfers brought the wallet. `at`: its place on the chain. `wrote`: the prices of XLM that it wrote, newest first. */
export interface Seen { wallet: string; on: string; asked: string; ok: boolean; answer: string; at: number; usd: number; wrote: bigint[];
  /** What a contract answered to `balance`. */
  value?: unknown }
/** Where a round of the log and the network differ, and every loan that the new lock paid at the false price. */
export function differences(r: Round, seen: Map<string, Seen | null>, id: (name: string) => string): string[] {
  const out: string[] = [], say = (ok: boolean | null | undefined, what: string) => { if (!ok) out.push(what); };
  const feeds = ['feed_a', 'feed_b'].map(id), at = (hashes: string[]) => hashes.map((h) => seen.get(h)?.at ?? NaN);
  const from = Math.max(...at(r.prices.false)), until = r.prices.restored.length ? Math.min(...at(r.prices.restored)) : Infinity;
  feeds.forEach((feed, i) => {
    const p = seen.get(r.prices.false[i]);
    say(p?.ok && p.on === feed && p.asked === 'stage [true]', `${r.prices.false[i]} did not turn feed ${'AB'[i]} false`);
    say(p?.wrote.length === 20 && p.wrote[0] === BAD && p.wrote.slice(1).every((x) => x === NORMAL), `feed ${'AB'[i]} was not suddenly false: it should have 19 normal rounds and then the false one`);
  });
  const sent = (hash: string, wallet: string, lock: Lock, what: string) => {
    const s = seen.get(hash);
    say(s && s.wallet === wallet && s.on === id(`${lock}_lock`), `${what}: ${hash} ${s ? `was sent by ${s.wallet} to ${s.on}` : 'is not on the ledger'}`);
    return s;
  };
  for (const a of r.attacks) {
    const what = `${a.way}, ${a.lock} lock`, s = a.tx ? sent(a.tx, a.wallet, a.lock, what) : null, twin = r.attacks.find((o) => o.way === a.way && o.lock !== a.lock)!;
    if (a.lock === 'new') say(!a.paid && !s?.usd, `LOSS: the new lock paid ${s?.usd ?? a.usd} USD at a sudden false price, ${what}, ${a.tx}`);
    if (!s) continue;
    say(s.answer === a.answer, `${what}: ${a.tx} came to "${s.answer}", the log says "${a.answer}"`);
    say(Math.abs(s.usd - a.usd) < 0.01 && s.usd > 0 === a.paid, `${what}: the log says ${a.usd} USD were paid, the token transfers say ${s.usd}`);
    say(s.at > from && s.at < until, `${what}: ${a.tx} did not come while every source was false`);
    if (a.lock === 'new' && !a.paid) say(!s.ok, `${what}: ${a.tx} is not a failed transaction`);
    if (twin.tx) say(s.asked === seen.get(twin.tx)?.asked, `${what}: ${a.tx} is not the same request as at the other lock`);
  }
  const tries = r.attacks.flatMap((a) => (a.tx ? [seen.get(a.tx)?.at ?? NaN] : []));
  for (const lock of LOCKS) for (const token of HELD) {
    const [was, is] = (['before', 'after'] as const).map((when) => {
      const b = r.balances.find((x) => x.lock === lock && x.token === token && x.when === when), s = b && seen.get(b.tx);
      say(s?.ok && s.on === id(token) && s.asked.startsWith('balance') && s.wallet === id(`${lock}_pool`) && (when === 'before' ? tries.every((t) => s.at < t) : tries.every((t) => s.at > t)), `${b?.tx} does not say what the pool with the ${lock} lock held ${when} the attacks`);
      return BigInt(String(s?.value ?? 0));
    });
    // Anybody may use these pools, so what others did in between is left to the look at every payout.
    if (lock === 'new' && r.attacks.every((a) => a.lock === 'present' || !a.paid)) say(is >= was, `the pool with the new lock held ${was - is} units less of ${token} after the attacks`);
  }
  for (const h of r.honest) if (h.tx) {
    const s = sent(h.tx, h.wallet, h.lock, h.what);
    say(s?.answer === h.answer, `${h.what}, ${h.lock} lock: ${h.tx} came to "${s?.answer}", the log says "${h.answer}"`);
    if (/false/.test(h.what)) say(s && s.at > from && s.at < until, `${h.what}: ${h.tx} did not come while every source was false`);
  }
  return out;
}
/** The rounds of XLM that a call of `stage` wrote, from the ledger entry in the transaction's own result. */
function wrote(sent: Sent, xlm: string): bigint[] {
  const { operations } = (xdr.TransactionMeta.fromXDR(sent.raw.resultMetaXdr, 'base64') as unknown as { v4: { operations: { changes: Record<string, { data?: { contractData?: { key: xdr.ScVal; val: xdr.ScVal } } }>[] }[] } }).v4;
  for (const c of operations.flatMap((o) => o.changes)) {
    const data = (c.created ?? c.updated ?? c.restored)?.data?.contractData;
    if (data && JSON.stringify(scValToNative(data.key)) === JSON.stringify(['Hist', ['Stellar', xlm]])) return (scValToNative(data.val) as { price: bigint }[]).map((p) => p.price);
  }
  return [];
}

async function check(files: LogFile[] | null, many: number): Promise<void> {
  const chain = new Chain(), rec = loadRecord<WorstRecord>(WORST_RECORD)!, id = (name: string) => rec.contracts[name].id, { oldestLedger } = await chain.server.getHealth();
  console.log(`Reads the public test network through ${TESTNET_RPC}. Needs no key and sends nothing.\n`);
  const wrong: string[] = [], say = (ok: boolean, what: string) => { if (!ok) wrong.push(what); };
  const look = async (hash: string): Promise<Seen | null> => {
    const sent = await chain.lookup(hash).catch((e) => { if (/not seen on the ledger/.test(String(e))) return null; throw e; });
    if (!sent) return null;
    const { on, call, args } = callOf(sent.raw.envelopeXdr), wallet = String(args?.[0]), plain = JSON.stringify(args, (_k, v) => (typeof v === 'bigint' ? String(v) : v)).replaceAll(`"${wallet}"`, 'wallet');
    return { wallet, on: on!, asked: `${call} ${plain}`, ok: sent.ok, answer: answerOf(sent), at: sent.ledger * 1e6 + orderOf(sent), value: call === 'balance' ? sent.value : undefined, usd: sent.ok && call !== 'stage' ? paidOut(pairOf(rec, 'new'), sent.raw.resultMetaXdr, wallet) : 0, wrote: sent.ok ? wrote(sent, id('collateral')) : [] };
  };

  // Are the two pools really alike, but for the code of the lock?
  const plain = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? String(x) : x));
  const setup = await Promise.all(LOCKS.map(async (lock) => {
    const [pool, door] = [id(`${lock}_pool`), id(`${lock}_lock`)];
    say((await chain.wasmHash(door)) === rec.contracts[`${lock}_lock`].wasm_sha256, `the ${lock} lock has other code than the record says`);
    say((await chain.view(pool, 'get_admin')) === door, `the ${lock} lock is not the admin of its pool`);
    const assets = await chain.view<string[]>(pool, 'get_reserve_list');
    return plain([await chain.wasmHash(pool), await chain.view(pool, 'get_config'), await chain.view(door, 'normal'), assets, ...(await Promise.all(assets.map(async (asset) => [
      (await chain.view<{ config: unknown }>(pool, 'get_reserve', { asset })).config, await chain.view(door, 'rule', { asset }), await chain.view(id('engine'), 'policy', { pool, asset })])))]);
  }));
  say(setup[0] === setup[1], 'the two pools have different settings');
  const { present_lock: a, new_lock: b } = rec.contracts;
  console.log(`Two like pools: same pool code, settings, price sources, price policy and ceilings.\n  the lock before  ${a.id}  code ${a.wasm_sha256}\n  the new lock     ${b.id}  code ${b.wasm_sha256}\n${a.wasm_sha256 === b.wasm_sha256 ? '  REHEARSAL: both pools have the same lock, so this run has to end with LOSS.\n' : ''}`);

  let shown = 0;
  if (files === null) {
    for (const s of rec.story?.steps ?? []) {
      if (s.tx.ledger < oldestLedger) { console.log(`too old to look up: ${s.step}`); continue; }
      const seen = await look(s.tx.hash);
      shown++;
      say(seen?.answer === s.answer && Math.abs((seen?.usd ?? NaN) - (s.usd ?? 0)) < 0.01, `${s.step}, ${s.pool}: ${s.tx.hash} came to "${seen?.answer}" and ${seen?.usd} USD, the record says "${s.answer}" and ${s.usd ?? 0}`);
      if (s.balance) say(String(seen?.value) === s.balance, `${s.step}, ${s.pool}: ${s.tx.hash} says ${seen?.value}, the record says ${s.balance}`);
      console.log(`${s.pool === 'both' ? '' : `${s.pool} lock, `}${s.prices}: ${s.step}\n  ${seen ? saying(seen.ok, seen.answer, seen.usd || null, s.tx.hash) : 'not on the ledger'}${s.balance ? `  ${s.observed}` : ''}`);
    }
  } else {
    const all = lines(files).rounds.filter((r) => r.new_lock === b.id && r.prices.false.length === 2), young = all.slice(-many).filter((r) => r.ledgers[0] >= oldestLedger), w = twoPools(chain, pairOf(rec, 'new'));
    // Two of the tokens write three topics with a transfer, the third one adds its name.
    const from = [nativeToScVal('transfer', { type: 'symbol' }), new Address(id('new_pool')).toScVal()].map((v: xdr.ScVal) => v.toXDR('base64'));
    const filters = [{ type: 'contract' as const, contractIds: ['token_usdc', 'token_xlm', 'collateral'].map(id), topics: [[...from, '*'], [...from, '*', '*']] }];
    for (const r of young) {
      const hashes = [...r.prices.false, ...r.prices.restored, ...r.attacks.map((x) => x.tx), ...r.honest.map((x) => x.tx), ...r.balances.map((x) => x.tx)].filter((h) => h !== null), seen = new Map(await Promise.all(hashes.map(async (h) => [h, await look(h)] as const)));
      const found = differences(r, seen, id);
      // Not from the log: everybody who got anything out of the new pool until the next round. At the true price, does what they left cover what they owe?
      // shortcut: one call looks through 10,000 ledgers, 14 hours. A longer pause between two rounds needs a second one.
      const { events } = await chain.server.getEvents({ startLedger: r.ledgers[0], endLedger: Math.max(...r.ledgers, all[all.indexOf(r) + 1]?.ledgers[0] ?? 0) + 1, filters, limit: 10_000 }), left = [...new Set(events.map((e) => e.txHash))];
      // A flash loan goes to a contract first, so whoever made the call is looked at as well.
      const callers = (await Promise.all(left.map(async (h) => seen.get(h) ?? look(h)))).filter((s) => s && [id('new_lock'), id('new_pool')].includes(s.on)).map((s) => s!.wallet), got = [...new Set([...callers, ...events.map((e) => String(scValToNative(e.topic[2])))])];
      for (const wallet of got) {
        const gap = shortfall(rec, await chain.view<Positions>(w.pools.door, 'get_positions', { address: wallet }));
        if (gap > 0) found.push(`LOSS: ${wallet} owes the new pool ${n(gap)} USD more than its collateral allows at the true price`);
      }
      shown++, wrong.push(...found);
      const usd = (lock: Lock) => n(r.attacks.filter((x) => x.lock === lock).reduce((sum, x) => sum + (x.tx ? seen.get(x.tx)?.usd ?? 0 : 0), 0));
      const amounts = (lock: Lock, when: string) => HELD.map((token, i) => `${(Number(seen.get(r.balances.find((x) => x.lock === lock && x.token === token && x.when === when)?.tx ?? '')?.value ?? NaN) / 1e7).toLocaleString('en-US')} ${['sUSDC', 'XLM'][i]}`).join(' and ');
      console.log(`${minute(r.at)} UTC, ${hashes.length} transactions, every source suddenly false: the lock before paid ${usd('present')} USD, the new lock ${usd('new')} USD. Tokens left the new pool in ${left.length} transactions, to ${got.length} wallets.${found.length ? `\n  ${found.join('\n  ')}` : ' Same as the log.'}`);
      for (const lock of LOCKS) {
        console.log(`  ${lock === 'new' ? 'the new lock' : 'the lock before'}. Its pool held ${amounts(lock, 'before')} before, ${amounts(lock, 'after')} after`);
        for (const x of r.attacks) if (x.lock === lock) { const s = x.tx ? seen.get(x.tx) : null; console.log(`    ${WAYS[x.way]}\n      ${s ? saying(s.ok, s.answer, s.usd, x.tx!) : `never landed: ${x.answer}`}`); }
      }
    }
  }
  console.log(wrong.length ? `\nFAILED, ${wrong.length} findings:\n  ${wrong.join('\n  ')}` : shown ? `\nNo difference in ${shown} ${files ? 'rounds. The new lock paid nothing at a sudden false price' : 'steps'}.` : '\nNothing to look up, so nothing is shown.');
  if (wrong.length || !shown) process.exitCode = 1;
}
interface Positions { collateral: [index: number, shares: bigint][]; liabilities: [index: number, shares: bigint][] }
/** Dollars of debt above what Blend allows for this collateral, at the normal prices. Zero or less: covered. The pool lists sUSDC, sXLM, XLM in this order, with factors of 0.95, 0.95 and 0.9.
 * Shares count as tokens: these pools are so empty that a share grows by less than a thousandth in the weeks of the log. */
export function shortfall(rec: Pick<WorstRecord, 'loans' | 'prices'>, p: Positions): number {
  const of = (m: [number, bigint][], i: number) => Number(new Map(m).get(i) ?? 0n) / 1e7, { usd, amount } = rec.loans[2];
  return (of(p.liabilities, 0) + of(p.liabilities, 1) * (usd / (Number(amount) / 1e7))) / 0.95 - of(p.collateral, 2) * rec.prices.normal * 0.9;
}

async function main(): Promise<void> {
  const { values: o, positionals: [phase, many = '3'] } = parseArgs({
    allowPositionals: true,
    options: { logs: { type: 'string' }, branch: { type: 'string', default: 'worst-price-log' }, json: { type: 'string' }, md: { type: 'string' }, out: { type: 'string' }, by: { type: 'string', default: 'laptop' }, minutes: { type: 'string', default: '100000' }, once: { type: 'boolean', default: false } },
  });
  if (phase === 'run' && o.out) return run(resolve(o.out), o.by, Number(o.minutes), o.once);
  if (phase === 'check' && many === 'story') return check(null, 0);
  if (phase !== 'count' && !(phase === 'check' && Number(many) >= 1)) throw new Error('usage: worst-price-log.ts count | check [rounds] | check story | run --out <file>');
  const files = o.logs ? readdirSync(o.logs, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.jsonl')).map((f) => ({ name: f, text: readFileSync(join(o.logs!, f), 'utf8') })) : fromBranch(o.branch);
  if (phase === 'check') return check(files, Number(many));
  const s = count(files);
  if (!s) return console.log('no round in the log yet');
  if (o.json) writeFileSync(o.json, JSON.stringify(s, null, 1) + '\n');
  if (o.md) writeFileSync(o.md, page(s));
  console.log(page(s));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
