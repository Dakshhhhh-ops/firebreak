// Compares our recorded transactions with the ones that Stellar's public Horizon server has. One request brings up to 100 transactions
// of an account, so that all the records take about a hundred requests.
import { hex } from "./format";
import { sleep } from "./sleep";

export const HORIZON = "https://horizon-testnet.stellar.org";
/** `digest`: of the signed envelope and of the network's result, for transactions whose record we keep. */
export interface Receipt {
  hash: string;
  source: string;
  ledger: number;
  ok: boolean;
  digest?: string;
}
/** src/generated/receipts.json, made by receipts() in scripts/build-data.mjs from deployments/evidence. */
export interface Packed {
  sources: string[];
  txs: [hash: string, source: number, ledger: number, ok: 0 | 1, digest: string][];
}
export const unpack = (p: Packed): Receipt[] =>
  p.txs.map(([hash, s, ledger, ok, digest]) => ({ hash, source: p.sources[s], ledger, ok: ok === 1, digest }));

/** The first 16 digits are enough to notice a difference. */
export const digest = async (envelope: string, result: string) =>
  hex(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(envelope + result))).subarray(0, 8),
  );

/** `unreachable`: a server didn't answer, or no longer has the account. It says nothing about the record. */
export interface Compared {
  asked: number;
  same: number;
  different: { hash: string; why: string }[];
  unreachable: number;
  why: string | null;
  requests: number;
}
interface Row {
  hash: string;
  ledger: number;
  successful: boolean;
  envelope_xdr: string;
  result_xdr: string;
}
type Page = { rows: Row[] } | { gone: string };

async function page(url: string, get: typeof fetch, wait: number, signal?: AbortSignal): Promise<Page> {
  let why = "";
  for (let i = 0; i < 4 && !signal?.aborted; i++) {
    if (i) await sleep(wait * 2 ** i);
    try {
      const r = await get(url, { signal: AbortSignal.timeout(20_000) });
      if (r.ok) return { rows: ((await r.json()) as { _embedded: { records: Row[] } })._embedded.records };
      if (r.status === 404 || r.status === 410)
        return { gone: "The test network no longer has these transactions. It is wiped from time to time." };
      why = r.status === 429 ? "The server asks for a break." : `The server answered with error ${r.status}.`;
    } catch {
      why = "The server didn't answer.";
    }
  }
  return { gone: why };
}

/** `news` after every request. Two requests at a time, as the public server is there for everybody. */
export async function compare(
  list: Receipt[],
  news: (c: Compared) => void,
  { get = fetch, wait = 1000, signal }: { get?: typeof fetch; wait?: number; signal?: AbortSignal } = {},
): Promise<Compared> {
  const c: Compared = { asked: 0, same: 0, different: [], unreachable: 0, why: null, requests: 0 };
  const by = new Map<string, Receipt[]>();
  for (const r of list) by.set(r.source, [...(by.get(r.source) ?? []), r]);
  const accounts = [...by.values()];
  const work = async () => {
    for (let mine; !signal?.aborted && (mine = accounts.pop());) {
      const left = new Map(mine.map((r) => [r.hash, r])),
        order = [...mine].sort((a, b) => a.ledger - b.ledger);
      while (left.size && !signal?.aborted) {
        const next = order.find((r) => left.has(r.hash))!;
        // A place in Stellar's history is the ledger's number times 2^32, and then the transaction's place in it.
        const p = await page(
          `${HORIZON}/accounts/${next.source}/transactions?include_failed=true&order=asc&limit=100&cursor=${BigInt(next.ledger) * 2n ** 32n - 1n}`,
          get,
          wait,
          signal,
        );
        c.requests++;
        const say = (r: Receipt, why: string | null) => {
          left.delete(r.hash);
          c.asked++;
          if (why) c.different.push({ hash: r.hash, why });
          else c.same++;
        };
        if ("gone" in p) {
          if (signal?.aborted) return;
          c.unreachable += left.size;
          c.asked += left.size;
          c.why = p.gone;
          left.clear();
        } else {
          for (const x of p.rows) {
            const r = left.get(x.hash);
            if (!r) continue;
            say(
              r,
              x.successful !== r.ok
                ? `The network says it ${x.successful ? "worked" : "failed"}, our record says the opposite.`
                : r.digest && x.ledger !== r.ledger
                  ? "It is in another ledger than in our record."
                  : r.digest && (await digest(x.envelope_xdr, x.result_xdr)) !== r.digest
                    ? "Its content or its result is not the recorded one."
                    : null,
            );
          }
          // The page began where this one has to be, and no account sends a hundred within one round of ours.
          if (left.has(next.hash)) say(next, "The network doesn't have it.");
        }
        news({ ...c });
      }
    }
  };
  await Promise.all([work(), work()]);
  return c;
}

/** The two public attack logs are branches of the repository. Every line is a round, with each call's wallet, transaction and answer. */
export const LOGS = { "worst-price-log": "The lock's log", "attack-log": "The earlier lock's log" } as const;
export type LogName = keyof typeof LOGS;
const REPO = "Dakshhhhh-ops/firebreak";
/** The calls of one round. A call that the lock refused in its own words worked on the network. One with an error number didn't. */
export function callsOf(line: string): Receipt[] {
  const round = JSON.parse(line) as Record<string, unknown> & { ledgers?: [number, number] };
  return Object.values(round)
    .flatMap((v) => (Array.isArray(v) ? v : []))
    .flatMap((x: { wallet?: string; tx?: string; answer?: string }) =>
      x?.wallet && x.tx && x.answer && round.ledgers
        ? [
            {
              hash: x.tx,
              source: x.wallet,
              ledger: round.ledgers[0],
              ok: x.answer === "Done" || x.answer.startsWith("Refused"),
            },
          ]
        : [],
    );
}
/** The newest calls in a log, about `most` of them, and how many rounds that is. */
export async function readLog(
  log: LogName,
  most: number,
  get: typeof fetch = fetch,
): Promise<{ calls: Receipt[]; rounds: number }> {
  const ask = async (url: string) => {
    const r = await get(url, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`GitHub answered with error ${r.status}.`);
    return r;
  };
  const { tree } = (await (await ask(`https://api.github.com/repos/${REPO}/git/trees/${log}?recursive=1`)).json()) as {
    tree: { path: string }[];
  };
  const calls: Receipt[] = [];
  let rounds = 0;
  for (const { path } of tree
    .filter((f) => /^logs\/.*\.jsonl$/.test(f.path))
    .sort((a, b) => (a.path < b.path ? 1 : -1))) {
    const text = await (await ask(`https://raw.githubusercontent.com/${REPO}/${log}/${path}`)).text();
    // Without its end a line is half written.
    for (const line of text.slice(0, text.lastIndexOf("\n")).split("\n").reverse()) {
      if (calls.length >= most) return { calls, rounds };
      const more = callsOf(line);
      if (more.length) {
        calls.push(...more);
        rounds++;
      }
    }
  }
  return { calls, rounds };
}
