// Network access for the census, with record/replay so tests never touch the network.
//   live:    plain fetch
//   record:  fetch, and store every response under its request key (CENSUS_RECORD=<file>)
//   replay:  answer only from a recorded file; a missing key is an error
import { readFileSync, writeFileSync } from 'node:fs';

export type Recording = Record<string, unknown>;

export interface Transport {
  getJson(url: string): Promise<unknown>;
  rpc(url: string, method: string, params: unknown): Promise<unknown>;
  save?(): void;
}

const key = (url: string, method?: string, params?: unknown) =>
  method ? `RPC ${url} ${method} ${JSON.stringify(params)}` : `GET ${url}`;

async function fetchJson(url: string, init?: RequestInit): Promise<{ status: number; body: unknown }> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, init);
    // public endpoints rate-limit; back off on 429/5xx
    if ((res.status === 429 || res.status >= 500) && attempt < 8) {
      await new Promise((r) => setTimeout(r, Math.min(30_000, 1000 * 2 ** attempt)));
      continue;
    }
    return { status: res.status, body: await res.json().catch(() => null) };
  }
}

export function liveTransport(recordTo?: string): Transport {
  const rec: Recording = {};
  return {
    async getJson(url) {
      const { status, body } = await fetchJson(url);
      // 404 is an answer (e.g. account not found), keep it so replay matches live
      const out = status === 200 || status === 404 ? { status, body } : null;
      if (!out) throw new Error(`GET ${url} -> HTTP ${status}`);
      rec[key(url)] = out;
      return out;
    },
    async rpc(url, method, params) {
      let b: { result?: unknown; error?: { code?: number } } = {};
      for (let attempt = 0; attempt < 8; attempt++) {
        const { status, body } = await fetchJson(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
        if (status !== 200) throw new Error(`RPC ${method} -> HTTP ${status}`);
        b = body as typeof b;
        if (b.error?.code !== -32004) break; // "preflight queue full; retry later"
        await new Promise((r) => setTimeout(r, Math.min(30_000, 1000 * 2 ** attempt)));
      }
      if (b.error) throw new Error(`RPC ${method} error: ${JSON.stringify(b.error)}`);
      rec[key(url, method, params)] = trim(method, b.result);
      return b.result;
    },
    save: recordTo ? () => writeFileSync(recordTo, JSON.stringify(rec, null, 1) + '\n') : undefined,
  };
}

// Keep only the simulate fields the census reads, so fixtures stay small.
function trim(method: string, result: unknown) {
  if (method !== 'simulateTransaction') return result;
  const r = result as { error?: string; results?: { xdr: string }[]; latestLedger?: number };
  return { error: r.error, results: r.results?.map((x) => ({ xdr: x.xdr })), latestLedger: r.latestLedger };
}

export function replayTransport(file: string): Transport {
  const rec = JSON.parse(readFileSync(file, 'utf8')) as Recording;
  const get = (k: string) => {
    if (!(k in rec)) throw new Error(`not in recording: ${k.slice(0, 160)}`);
    return rec[k];
  };
  return {
    getJson: async (url) => get(key(url)),
    rpc: async (url, method, params) => get(key(url, method, params)),
  };
}
