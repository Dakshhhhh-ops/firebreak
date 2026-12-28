// Every write to a pool's own ledger entry, from now back to the pool's creation.
//
// A pool keeps its status in its contract instance. When a transaction changes that entry, the ledger records the entry before and
// after, and the "before" names the ledger that wrote it. So each write points at the one before it, and following them misses none.
// The ledgers come from the public Stellar data set on AWS, one file per ledger since the first, free and without an account.
import { zstdDecompressSync } from 'node:zlib';
import { FeeBumpTransaction, Networks, StrKey, Transaction, TransactionBuilder, scValToNative, xdr } from '@stellar/stellar-sdk';
import { fetchRetry } from './transport.ts';

export const LEDGER_ARCHIVE = 'https://aws-public-blockchain.s3.us-east-2.amazonaws.com/v1.1/stellar/ledgers/pubnet';
const PER_FOLDER = 64_000;

/** Files are named by the ledger counted down from 0xffffffff, so that the newest comes first in a listing. */
export function ledgerUrl(seq: number): string {
  const down = (n: number) => (0xffffffff - n).toString(16).toUpperCase().padStart(8, '0');
  const first = seq - (seq % PER_FOLDER);
  return `${LEDGER_ARCHIVE}/${down(first)}--${first}-${first + PER_FOLDER - 1}/${down(seq)}--${seq}.xdr.zst`;
}

export type LedgerSource = (seq: number) => Promise<Uint8Array>; // the file as it is stored, zstd-compressed

export const liveLedgers: LedgerSource = async (seq) => {
  for (let i = 1; ; i++) {
    const res = await fetchRetry(ledgerUrl(seq));
    if (!res.ok) throw new Error(`ledger ${seq}: HTTP ${res.status}`);
    // fetchRetry's 20 seconds also end a slow download, after the answer has begun.
    const file = await res.arrayBuffer().catch((e) => { if (i === 5) throw e; });
    if (file) return new Uint8Array(file);
  }
};

export interface PoolWrite {
  ledger: number; time: string; tx: string;
  before: number | null; after: number; // pool status. before is null when the pool was created
  admin: string; // the pool's admin after the write
  // Blend names the admin in the event of set_status and nobody in the event of update_status, which anyone can call.
  by: 'admin' | 'rule' | null; // null: the write was not about the status
  called: string[]; // the contract and function each operation called
  signatures: number | null; // how many different keys signed. null: not counted
  restored: boolean; // the entry came back from the archive, where unused entries go. That wipes the pointer to the write before
  previous: number | null; // the ledger of the write before. null at the creation and after a restore
}

const status = (entry: any) => {
  const data: Record<string, any> = {};
  for (const m of entry.data.contractData.val.instance.storage ?? []) data[String(scValToNative(m.key))] = scValToNative(m.val);
  return { status: Number(data.Config?.status ?? 6), admin: String(data.Admin) };
};

function* envelopes(set: any): Generator<any> {
  if (Array.isArray(set)) for (const x of set) yield* envelopes(x);
  else if (set && typeof set === 'object' && !(set instanceof Uint8Array)) {
    if (String(set.type ?? '').startsWith('envelopeType')) yield set;
    else for (const k of Object.keys(set)) yield* envelopes(set[k]);
  }
}

/** The writes to one pool's instance in one ledger, in the order they were applied. */
export function poolWrites(file: Uint8Array, pool: string): PoolWrite[] {
  const id = Buffer.from(StrKey.decodeContract(pool));
  const same = (h: any) => !!h && id.equals(Buffer.from(h.value ?? h)); // a hash is its bytes, or an object around them
  const batch: any = xdr.LedgerCloseMetaBatch.fromXDR(zstdDecompressSync(file));
  const out: PoolWrite[] = [];
  for (const meta of batch.ledgerCloseMetas) {
    const l = meta.v2 ?? meta.v1;
    if (!l) throw new Error(`unknown ledger format ${meta.type}`);
    const head = l.ledgerHeader.header;
    const isPool = (e: any) => e?.data?.type === 'contractData' && e.data.contractData.key.type === 'scvLedgerKeyContractInstance'
      && same(e.data.contractData.contract.contractId);
    let byHash: Map<string, Transaction | FeeBumpTransaction> | null = null;
    for (const t of l.txProcessing) {
      const m = t.txApplyProcessing.v4 ?? t.txApplyProcessing.v3;
      for (const [i, op] of (m?.operations ?? []).entries()) {
        let before: any = null, after: any = null, restored = false;
        for (const c of op.changes) {
          if (isPool(c.restored)) { restored = true; before ??= c.restored; after = c.restored; }
          if (isPool(c.state)) before ??= c.state;
          const now = c.updated ?? c.created;
          if (isPool(now)) after = now;
        }
        if (!after) continue;
        if (!byHash) {
          byHash = new Map();
          for (const e of envelopes(l.txSet)) {
            const tx = TransactionBuilder.fromXDR(e.toXDR('base64'), Networks.PUBLIC);
            byHash.set(Buffer.from(tx.hash()).toString('hex'), tx);
          }
        }
        const hash = Buffer.from(t.result.transactionHash.value ?? t.result.transactionHash).toString('hex');
        const tx = byHash.get(hash);
        if (!tx) throw new Error(`ledger ${head.ledgerSeq}: no envelope for ${hash}`);
        const events = [...(m.operations[i].events ?? []), ...(m.sorobanMeta?.events ?? [])];
        const set = events.find((e: any) => same(e.contractId) && scValToNative(e.body.v0.topics[0]) === 'set_status');
        const now = status(after), was = before && status(before);
        out.push({
          ledger: Number(head.ledgerSeq), time: new Date(Number(head.scpValue.closeTime) * 1000).toISOString(), tx: hash,
          before: was ? was.status : null, after: now.status, admin: now.admin,
          by: set ? (set.body.v0.topics.length > 1 ? 'admin' : 'rule') : null,
          ...about(tx), restored, previous: before && !restored ? Number(before.lastModifiedLedgerSeq) : null,
        });
      }
    }
  }
  return out;
}

/** What a transaction called, and how many different keys signed it: on the transaction itself, or on an authorization inside it. */
function about(tx: Transaction | FeeBumpTransaction): Pick<PoolWrite, 'called' | 'signatures'> {
  const inner = 'innerTransaction' in tx ? tx.innerTransaction : tx;
  const called: string[] = [];
  // A signature on the transaction names its key only by the last 4 bytes.
  const keys = new Set([...tx.signatures, ...inner.signatures].map((s: any) => hex(s.hint.value ?? s.hint)));
  let known = true;
  for (const op of inner.operations as any[]) {
    const call = op.func?.invokeContract;
    if (call) called.push(`${scValToNative(xdr.ScVal.scvAddress(call.contractAddress))}.${call.functionName}`);
    for (const { credentials } of op.auth ?? []) {
      const own = Object.values(credentials).find((v: any) => v?.signature) as any; // none where the sender's signature is enough
      const by = own ? scValToNative(own.signature) : [];
      if (Array.isArray(by)) for (const s of by) keys.add(hex(s.public_key.slice(-4)));
      // A contract account lists its signers. One with nothing next to it is an account that signs an authorization of its own.
      else if (by?.signers) for (const [name, s] of Object.entries<Uint8Array>(by.signers)) { if (s.length) keys.add(name); }
      else known = false;
    }
  }
  return { called, signatures: known ? keys.size : null };
}
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

// The write before each restore, as `node src/last-write.ts <pool> <ledger of the restore>` finds it in the network's own state files.
const BEFORE_RESTORE: Record<string, number> = {
  'CAE7QVOMBLZ53CDRGK3UNRRHG5EZ5NQA7HHTFASEMYBWHG6MDFZTYHXC:64087833': 62600303, // Orbit
  'CBYOBT7ZCCLQCBUYYIABZLSEGDPEUWXCUXQTZYOG3YBDR7U357D5ZIRF:63605731': 61559965, // Forex
  'CDMAVJPFXPADND3YRL4BSM3AKZWCTFMX27GLLXCML3PD62HEQS5FPVAI:65124807': 64165939, // Etherfuse
};

/** Follows the writes from `last`, the ledger the network names as the latest one, back to the pool's creation. Oldest first. */
export async function poolHistory(pool: string, last: number, ledgers: LedgerSource): Promise<PoolWrite[]> {
  const out: PoolWrite[] = [];
  for (let seq: number | null = last; seq !== null;) {
    const here = poolWrites(await ledgers(seq), pool);
    if (!here.length) throw new Error(`${pool}: no write in ledger ${seq}, where the entry says one is`);
    out.unshift(...here);
    const before: number | null | undefined = here[0].restored ? BEFORE_RESTORE[`${pool}:${seq}`] : here[0].previous;
    if (before === undefined) throw new Error(`${pool} came back from the archive in ledger ${seq}. Find the write before it with src/last-write.ts and add it to BEFORE_RESTORE`);
    if (before !== null && before >= seq) throw new Error(`${pool}: ledger ${seq} points forward`);
    seq = before;
  }
  return out;
}
