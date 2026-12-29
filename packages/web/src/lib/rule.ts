// Runs firebreak-core, compiled to WebAssembly (rule/), over recorded price history.
export interface Ticks {
  n: number;
  price: BigInt64Array;
  ts: Uint32Array;
  close: Uint32Array;
  ledger: Uint32Array;
}
export interface RuleCfg {
  records: number;
  min_history: number;
  max_dev_bps: number;
  max_age: number;
  resolution: number;
  normal_rounds: number;
  band_bps: number;
  min_hold_ledgers: number;
}
export interface Freeze {
  from: number;
  to: number;
  median: number;
  dev_bps: number;
  outcome: "open" | "recovered" | "dao";
}

/** Feed prices have 14 decimals. */
export const toUsd = (p: bigint) => Number(p) / 1e14;

export async function gunzip(data: BodyInit): Promise<ArrayBuffer> {
  return new Response(new Response(data).body!.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

/** Reads the columns packHistory() in scripts/build-data.mjs wrote. */
export function decode(buf: ArrayBuffer): Ticks {
  const n = buf.byteLength / 20;
  const col = (k: number) => new Uint32Array(buf, 8 * n + 4 * n * k, n);
  const ts = col(0),
    lag = col(1),
    ledger = col(2),
    close = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    if (i) {
      ts[i] += ts[i - 1];
      ledger[i] += ledger[i - 1];
    }
    close[i] = ts[i] + lag[i];
  }
  return { n, price: new BigInt64Array(buf, 0, n), ts, close, ledger };
}

const TICK = 24,
  FREEZE = 24,
  CAP = 50_000;

/** Loads one asset's history into a WASM instance. The returned function re-runs the rule for any thresholds. */
export async function loadRule(wasm: BufferSource, t: Ticks, daoAfterLedgers: number) {
  const { instance } = await WebAssembly.instantiate(wasm);
  const { memory, walk } = instance.exports as { memory: WebAssembly.Memory; walk: (...a: number[]) => number };
  const base = memory.buffer.byteLength;
  const out = base + t.n * TICK;
  memory.grow(Math.ceil((t.n * TICK + CAP * FREEZE) / 65536));
  const v = new DataView(memory.buffer);
  for (let i = 0, p = base; i < t.n; i++, p += TICK) {
    v.setBigInt64(p, t.price[i], true);
    v.setUint32(p + 8, t.ts[i], true);
    v.setUint32(p + 12, t.close[i], true);
    v.setUint32(p + 16, t.ledger[i], true);
  }
  return (c: RuleCfg): Freeze[] => {
    const n = walk(
      base,
      t.n,
      out,
      CAP,
      c.records,
      c.min_history,
      c.max_dev_bps,
      c.max_age,
      c.resolution,
      c.normal_rounds,
      c.band_bps,
      c.min_hold_ledgers,
      daoAfterLedgers,
    );
    return Array.from({ length: n }, (_, i) => {
      const p = out + i * FREEZE;
      return {
        median: toUsd(v.getBigInt64(p, true)),
        from: v.getUint32(p + 8, true),
        to: v.getUint32(p + 12, true),
        dev_bps: v.getUint32(p + 16, true),
        outcome: (["open", "recovered", "dao"] as const)[v.getUint32(p + 20, true)],
      };
    });
  };
}
