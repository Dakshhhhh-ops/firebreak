// Collects real mainnet requests to the two Blend pools that lend today, from the ledger right after the copy (66250751) on,
// with the state each one met, and writes replays.json. crates/replay-lab/tests/mainnet_fidelity.rs replays them offline.
// Read-only: getEvents, getTransaction and getLedgerEntries on a public RPC. No key, nothing signed or sent.
//   node eval/mainnet-copy/fetch.ts            (needs packages/sdk/node_modules: `cd packages/sdk && npm ci`)
//
// The state before a request, for each entry its transaction declares (its footprint), comes from mainnet's own record:
// - an entry the request changed: the value the record of that transaction gives from before the change;
// - else the first later change of that entry, by any transaction we saw, gives the value from before that change;
// - else the entry as it is now, if it last changed before the request's ledger.
// An entry none of these gives is listed as unknown and its request is left out, with that reason.
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { xdr, StrKey } = createRequire(new URL('../../packages/sdk/', import.meta.url))('@stellar/stellar-sdk');
const RPC = 'https://rpc.lightsail.network';
const COPY = 66250751;
const POOLS: Record<string, string> = {
  CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO: 'Fixed v2.1',
  CACSQWCMKG45TUHCQ3LXHOB7YEEJH4W376ZHQPXH2IZ3TE4NJHFZMCY7: 'BLNT Fixed',
};
const REQUESTS = ['supply', 'withdraw', 'supply_collateral', 'withdraw_collateral', 'borrow', 'repay', 'flash_loan'];
const CAP = Number(process.argv[2] ?? 60); // the first CAP requests in ledger order, no other choice

async function call(method: string, params: unknown): Promise<any> {
  for (let tries = 0; ; tries++) {
    try {
      const res = await fetch(RPC, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      const body = await res.json();
      if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
      return body.result;
    } catch (err) {
      if (tries >= 4) throw err;
      await new Promise((r) => setTimeout(r, 2000 * (tries + 1)));
    }
  }
}

/** Every transaction with an event of these contracts, from `start` on: hash -> ledger. */
async function eventTxs(contracts: string[], start: number, end: number, topics?: string[][]) {
  const found = new Map<string, { ledger: number; names: Set<string>; pool?: string }>();
  let cursor: string | undefined;
  for (;;) {
    const filters = [{ type: 'contract', contractIds: contracts, ...(topics ? { topics } : {}) }];
    const r = await call('getEvents', cursor ? { filters, pagination: { cursor, limit: 10000 } } : { startLedger: start, endLedger: end, filters, pagination: { limit: 10000 } });
    for (const e of r.events) {
      const row = found.get(e.txHash) ?? { ledger: e.ledger, names: new Set<string>() } as { ledger: number; names: Set<string>; pool?: string };
      const t0 = xdr.ScVal.fromXDR(e.topic[0], 'base64');
      if (POOLS[e.contractId] && t0.type === 'scvSymbol') { row.names.add(t0.sym.toString()); row.pool = POOLS[e.contractId]; }
      found.set(e.txHash, row);
    }
    if (!r.events.length || !r.cursor || r.events.length < 10000) break;
    cursor = r.cursor;
  }
  return found;
}

function keyOf(entry: any): any {
  const d = entry.data;
  switch (d.type) {
    case 'contractData': {
      const c = d.contractData;
      return xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: c.contract, key: c.key, durability: c.durability }));
    }
    case 'contractCode': return xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: d.contractCode.hash }));
    case 'account': return xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: d.account.accountId }));
    case 'trustline': return xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({ accountId: d.trustLine.accountId, asset: d.trustLine.asset }));
    case 'ttl': return xdr.LedgerKey.ttl(new xdr.LedgerKeyTtl({ keyHash: d.ttl.keyHash }));
    default: return null;
  }
}
const b64 = (x: any) => x.toXDR('base64');

interface Tx {
  hash: string; ledger: number; order: number; time: number; status: string; pool?: string;
  envelope: any; meta: any; names: string[];
  /** key -> [value before, value after], from this transaction's record; null is no entry. Only data, never TTLs. */
  changes: Map<string, [string | null, string | null]>;
}

async function load(hash: string, names: string[]): Promise<Tx> {
  const r = await call('getTransaction', { hash });
  const meta = xdr.TransactionMeta.fromXDR(r.resultMetaXdr, 'base64');
  const v = meta.type === 'v4' ? meta.v4 : meta.v3;
  const changes = new Map<string, [string | null, string | null]>();
  for (const op of v.operations) {
    let before: Map<string, string | null> = new Map();
    for (const c of op.changes) {
      const kind = c.type;
      if (kind === 'ledgerEntryState' || kind === 'ledgerEntryRestored') {
        const e = kind === 'ledgerEntryState' ? c.state : c.restored;
        const k = keyOf(e); if (!k || k.type === 'ttl') continue;
        before.set(b64(k), b64(e.data));
        if (kind === 'ledgerEntryRestored') changes.set(b64(k), [b64(e.data), b64(e.data)]);
        continue;
      }
      if (kind === 'ledgerEntryCreated' || kind === 'ledgerEntryUpdated') {
        const e = kind === 'ledgerEntryCreated' ? c.created : c.updated;
        const k = keyOf(e); if (!k || k.type === 'ttl') continue;
        const was = changes.get(b64(k))?.[0] ?? (before.has(b64(k)) ? before.get(b64(k))! : null);
        changes.set(b64(k), [was, b64(e.data)]);
      } else if (kind === 'ledgerEntryRemoved') {
        const k = c.removed; if (k.type === 'ttl') continue;
        const was = changes.get(b64(k))?.[0] ?? before.get(b64(k)) ?? null;
        changes.set(b64(k), [was, null]);
      }
    }
  }
  return { hash, ledger: r.ledger, order: r.applicationOrder, time: Number(r.createdAt), status: r.status, envelope: xdr.TransactionEnvelope.fromXDR(r.envelopeXdr, 'base64'), meta: v, names, changes };
}

function inner(env: any) {
  return env.type === 'envelopeTypeTxFeeBump' ? env.feeBump.tx.innerTx.v1.tx : env.v1.tx;
}

const latest = (await call('getLatestLedger', {})).sequence as number;
const pools = await eventTxs(Object.keys(POOLS), COPY + 1, latest);
const hashes = [...pools.entries()].sort((a, b) => a[1].ledger - b[1].ledger);
console.log(`${hashes.length} transactions with events of the two pools, ledgers ${COPY + 1}..${latest}`);
const txs: Tx[] = [];
for (const [h, row] of hashes) txs.push({ ...(await load(h, [...row.names])), pool: row.pool });
txs.sort((a, b) => a.ledger - b.ledger || a.order - b.order);
const requests = txs.filter((t) => t.names.some((n) => REQUESTS.includes(n))).slice(0, CAP);
const lastLedger = requests.at(-1)?.ledger ?? latest;
console.log(`${requests.length} requests (cap ${CAP}), up to ledger ${lastLedger}`);

// Other contracts whose entries the requests read: every transaction with their events goes into what we saw, so their later changes are known.
const footprint = (t: Tx) => {
  const fp = inner(t.envelope).ext.sorobanData.resources.footprint;
  return { ro: fp.readOnly.map(b64) as string[], rw: fp.readWrite.map(b64) as string[] };
};
const ownerOf = (k: string) => {
  const key = xdr.LedgerKey.fromXDR(k, 'base64');
  const c = key.type === 'contractData' ? key.contractData.contract : null;
  return c?.type === 'scAddressTypeContract' ? StrKey.encodeContract(Buffer.from(c.contractId.value)) : null;
};

// Entries now, with the ledger each last changed in.
const allKeys = [...new Set(requests.flatMap((t) => { const f = footprint(t); return [...f.ro, ...f.rw]; }))];
const now = new Map<string, { data: string; modified: number; until?: number }>();
let readAt = 0;
for (let i = 0; i < allKeys.length; i += 200) {
  const r = await call('getLedgerEntries', { keys: allKeys.slice(i, i + 200) });
  readAt = r.latestLedger;
  for (const e of r.entries) now.set(e.key, { data: e.xdr, modified: e.lastModifiedLedgerSeq, until: e.liveUntilLedgerSeq });
}
// Transactions after the read could have changed these entries again: take every event up to the read too.
const seen = new Map(txs.map((t) => [t.hash, t]));
for (const [h, row] of await eventTxs(Object.keys(POOLS), latest + 1, readAt + 1)) if (!seen.has(h)) seen.set(h, await load(h, [...row.names]));
const others = [...new Set(allKeys.map(ownerOf).filter((o): o is string => !!o && !POOLS[o]))];
// shortcut: contracts whose entries change without an event of their own stay unknown and their requests are left out, as said above.
for (const o of others) {
  const key = (k: string) => ownerOf(k) === o;
  const late = requests.filter((t) => { const f = footprint(t); return [...f.ro, ...f.rw].some((k) => key(k) && (now.get(k)?.modified ?? 0) >= t.ledger && !t.changes.has(k)); });
  if (!late.length) continue;
  // A token is too busy to read whole: only events that name one of the holders read here.
  const holders = [...new Set(allKeys.filter(key).map((k) => xdr.LedgerKey.fromXDR(k, 'base64').contractData.key).filter((v: any) => v.type === 'scvVec' && v.vec[0]?.type === 'scvSymbol' && v.vec[0].sym.toString() === 'Balance').map((v: any) => b64(v.vec[1])))];
  const found = holders.length ? new Map<string, { ledger: number; names: Set<string> }>() : await eventTxs([o], late[0].ledger, readAt + 1);
  for (const h of holders) for (const topics of [[['*', h, '**']], [['*', '*', h, '**']]]) {
    for (const [tx, row] of await eventTxs([o], late[0].ledger, readAt + 1, topics)) found.set(tx, row);
  }
  console.log(`${o}: ${found.size} transactions with its events after ledger ${late[0].ledger}`);
  for (const [h, row] of found) if (!seen.has(h)) seen.set(h, await load(h, [...row.names]));
}
const known = [...seen.values()].sort((a, b) => a.ledger - b.ledger || a.order - b.order);

const network = { passphrase: 'Public Global Stellar Network ; September 2015', protocol: (await call('getLatestLedger', {})).protocolVersion };
const out = [];
const code = new Map<string, string>();
for (const t of requests) {
  const f = footprint(t);
  const before: [string, string | null, string][] = [];
  const unknown: string[] = [];
  for (const k of [...new Set([...f.ro, ...f.rw])]) {
    const key = xdr.LedgerKey.fromXDR(k, 'base64');
    if (key.type === 'contractCode') {
      const c = now.get(k); if (!c) { unknown.push(k); continue; }
      code.set(Buffer.from(key.contractCode.hash.value).toString('hex'), c.data);
      continue;
    }
    if (t.changes.has(k)) { before.push([k, t.changes.get(k)![0], 'its own record']); continue; }
    const next = known.find((o) => (o.ledger > t.ledger || (o.ledger === t.ledger && o.order > t.order)) && o.changes.has(k));
    if (next) { before.push([k, next.changes.get(k)![0], `the next change, ${next.hash}`]); continue; }
    const c = now.get(k);
    if (c && c.modified < t.ledger) { before.push([k, c.data, `unchanged since ledger ${c.modified}`]); continue; }
    if (!c) { before.push([k, null, 'no entry now, and no change seen']); continue; }
    unknown.push(k);
  }
  const fn = inner(t.envelope).operations[0].body.invokeHostFunctionOp.hostFunction;
  const sm = t.meta.sorobanMeta;
  out.push({
    tx: t.hash, ledger: t.ledger, order: t.order, time: t.time, pool: t.pool,
    events: t.names, status: t.status,
    function: b64(fn),
    // the result mainnet recorded: what the call returned, and every entry it changed, as it was after
    returned: sm?.returnValue ? b64(sm.returnValue) : null,
    after: [...t.changes.entries()].map(([k, [, a]]) => [k, a]),
    before: before.map(([k, v, why]) => ({ key: k, data: v, from: why })),
    unknown,
  });
}
writeFileSync(new URL('./replays.json', import.meta.url), JSON.stringify({
  about: 'Real mainnet requests to the two Blend pools that lend today, the first ' + CAP + ' from ledger ' + (COPY + 1) + ' on, with the state each met and the result mainnet recorded. Written by fetch.ts, read by crates/replay-lab/tests/mainnet_fidelity.rs.',
  rpc: RPC, copy_ledger: COPY, read_at: readAt, network, transactions_seen: known.length,
  code: Object.fromEntries(code), requests: out,
}, null, 1) + '\n');
console.log(`wrote replays.json: ${out.length} requests, ${out.filter((r) => r.unknown.length).length} with an unknown entry`);
