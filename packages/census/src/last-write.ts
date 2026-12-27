// node src/last-write.ts <pool> <ledger>
// The ledger that last wrote a pool's instance before <ledger>, from the network's own state files in the public history archive.
// Needed after a restore, which wipes that number from the entry. It can stream up to about 5 GB and stores nothing.
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { StrKey, xdr } from '@stellar/stellar-sdk';

const ARCHIVE = 'https://history.stellar.org/prd/core-live/core_live_001';
const [pool, ledger] = [process.argv[2], Number(process.argv[3])];
const id = Buffer.from(StrKey.decodeContract(pool));
const path = (kind: string, name: string) => `${ARCHIVE}/${kind}/${name.slice(0, 2)}/${name.slice(2, 4)}/${name.slice(4, 6)}/${kind}-${name}`;
const get = async (url: string) => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r; };

/** The pool's instance in one state file. null: this file says it is no longer in this list. undefined: not mentioned. */
async function find(bucket: string, type: { fromXDR(b: Uint8Array): any }): Promise<number | null | undefined> {
  let rest: Buffer = Buffer.alloc(0), found: number | null | undefined;
  for await (const part of Readable.fromWeb((await get(path('bucket', bucket) + '.xdr.gz')).body as any).pipe(createGunzip())) {
    rest = Buffer.concat([rest, part]);
    let at = 0;
    for (let n; at + 4 <= rest.length && at + 4 + (n = rest.readUInt32BE(at) & 0x7fffffff) <= rest.length; at += 4 + n) {
      const record = rest.subarray(at + 4, at + 4 + n);
      if (!record.includes(id)) continue;
      const e = type.fromXDR(record), entry = e.liveEntry ?? e.initEntry ?? e.archivedEntry;
      const key = (entry?.data ?? e.deadEntry ?? e.key)?.contractData;
      if (key?.key.type !== 'scvLedgerKeyContractInstance' || !id.equals(Buffer.from(key.contract.contractId?.value ?? []))) continue;
      found = entry ? Number(entry.lastModifiedLedgerSeq) : null;
    }
    rest = rest.subarray(at);
  }
  return found;
}

const checkpoint = Math.floor(ledger / 64) * 64 - 1; // a state file is written every 64 ledgers
const state = (await (await get(path('history', checkpoint.toString(16).padStart(8, '0')) + '.json')).json()) as Record<string, { curr: string; snap: string }[]>;
// Entries nobody used for months are in the archive list, all others in the current one. In both, the newest files come first.
for (const [list, type] of [['hotArchiveBuckets', xdr.HotArchiveBucketEntry], ['currentBuckets', xdr.BucketEntry]] as const) {
  for (const bucket of (state[list] ?? []).flatMap((l) => [l.curr, l.snap]).filter((b) => !/^0+$/.test(b))) {
    const at = await find(bucket, type as any);
    if (at) { console.log(`${pool}\nlast written in ledger ${at}, as of ledger ${checkpoint} (${list}, file ${bucket.slice(0, 8)})`); process.exit(); }
    if (at === null) break; // gone from this list: look in the other one
  }
}
throw new Error(`no entry for ${pool} as of ledger ${checkpoint}`);
