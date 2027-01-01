// What the engine hashes when it opens an incident. No node imports: the website uses this too.
type Round = { price: bigint; timestamp: bigint };
export interface EvidenceInput {
  opened_ts: bigint;
  resolution: bigint;
  policy: {
    records: number;
    min_history: number;
    max_dev_bps: number;
    max_age: bigint;
    ref_max_dev_bps: number;
    require_ref: boolean;
    level: number;
    min_hold_ledgers: number;
    normal_rounds: number;
    band_bps: number;
  };
  /** Newest first, as the feed gave them. */
  rounds: Round[];
  refs?: (Round & { position: number; max_age: bigint })[];
}

/** The bytes behind `evidence_hash`. Layout: "Evidence hash" in docs/handoff/contracts.md. */
export function evidenceBytes({
  opened_ts,
  resolution,
  policy: p,
  rounds,
  refs = [],
}: EvidenceInput): Uint8Array<ArrayBuffer> {
  const v = new DataView(new ArrayBuffer(76 + 24 * rounds.length + 36 * refs.length));
  let at = 0;
  const u32 = (n: number | boolean) => {
    v.setUint32(at, Number(n));
    at += 4;
  };
  const u64 = (n: bigint) => {
    v.setBigUint64(at, n);
    at += 8;
  };
  const i128 = (n: bigint) => {
    v.setBigInt64(at, n >> 64n);
    v.setBigUint64(at + 8, n);
    at += 16;
  };
  for (const c of "FBEVID01") v.setUint8(at++, c.charCodeAt(0));
  u64(opened_ts);
  u32(p.records);
  u32(p.min_history);
  u32(p.max_dev_bps);
  u64(p.max_age);
  u64(resolution);
  u32(p.ref_max_dev_bps);
  u32(p.require_ref);
  u32(p.level);
  u32(p.min_hold_ledgers);
  u32(p.normal_rounds);
  u32(p.band_bps);
  u32(rounds.length);
  for (const r of rounds) {
    i128(r.price);
    u64(r.timestamp);
  }
  u32(refs.length);
  for (const r of refs) {
    u32(r.position);
    i128(r.price);
    u64(r.timestamp);
    u64(r.max_age);
  }
  return new Uint8Array(v.buffer);
}
