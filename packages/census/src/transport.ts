// Network access for the census, with record/replay so tests never touch the network.
//   live:    plain fetch
//   record:  fetch, and store every response in `rec` under its request key
//   replay:  answer only from a recording; a missing key is an error
// The browser uses the live one too, so nothing here may import from node.

export type Recording = Record<string, unknown>;

export interface Transport {
  getJson(url: string): Promise<unknown>;
  rpc(url: string, method: string, params: unknown): Promise<unknown>;
}

const key = (url: string, method?: string, params?: unknown) =>
  method ? `RPC ${url} ${method} ${JSON.stringify(params)}` : `GET ${url}`;

/** fetch that waits and tries again when the network drops, an answer takes over 20 s, or the server is busy (429 or 5xx). Several addresses take turns. */
export async function fetchRetry(url: string | string[], init?: RequestInit, tries = 9): Promise<Response> {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch([url].flat()[(i - 1) % [url].flat().length], { ...init, signal: AbortSignal.timeout(20_000) });
      if (i >= tries || !(res.status === 429 || res.status >= 500)) return res;
    } catch (e) {
      if (i >= tries) throw e;
    }
    await backoff(i);
  }
}
const backoff = (i: number) => new Promise((r) => setTimeout(r, Math.min(30_000, 500 * 2 ** i)));

/** `backupRpc` serves the same network and is asked when the first RPC doesn't answer. */
export function liveTransport(rec: Recording = {}, tries = 9, backupRpc?: string): Transport {
  const fetchJson = async (url: string | string[], init?: RequestInit) => {
    const res = await fetchRetry(url, init, tries);
    return { status: res.status, body: (await res.json().catch(() => null)) as unknown };
  };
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
      for (let attempt = 1; attempt <= tries; attempt++) {
        const { status, body } = await fetchJson(backupRpc ? [url, backupRpc] : url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        });
        if (status !== 200) throw new Error(`RPC ${method} -> HTTP ${status}`);
        if (!body) throw new Error(`RPC ${method} -> not JSON`);
        b = body as typeof b;
        if (b.error?.code !== -32004) break; // "preflight queue full; retry later"
        if (attempt < tries) await backoff(attempt);
      }
      if (b.error) throw new Error(`RPC ${method} error: ${JSON.stringify(b.error)}`);
      rec[key(url, method, params)] = trim(method, b.result);
      return b.result;
    },
  };
}

// Keep only the simulate fields the census reads, so fixtures stay small.
function trim(method: string, result: unknown) {
  if (method !== 'simulateTransaction') return result;
  const r = result as { error?: string; results?: { xdr: string }[]; latestLedger?: number };
  return { error: r.error, results: r.results?.map((x) => ({ xdr: x.xdr })), latestLedger: r.latestLedger };
}

export function replayTransport(rec: Recording): Transport {
  const get = (k: string) => {
    if (!(k in rec)) throw new Error(`not in recording: ${k.slice(0, 160)}`);
    return rec[k];
  };
  return {
    getJson: async (url) => get(key(url)),
    rpc: async (url, method, params) => get(key(url, method, params)),
  };
}
