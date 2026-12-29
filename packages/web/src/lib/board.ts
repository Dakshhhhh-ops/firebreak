// The board on #/price: every token that the four feeds with a list price, each judged now through our /api/price, the same check as one token. Read only.
// Through /api/price and not straight from the browser: a hundred tokens at once made the public nodes refuse the browser (28 Dec 2026).
import type { PriceAnswer } from "./price-answer";
import { FEEDS, keyOf, type Sources, type Token } from "./sources";

/** Our check refuses a price or a second source older than this. */
export const FRESH = 600;
const LISTS = ["CAFJZQ", "CALI2B", "CBMGLK", "CBKGPW"].map((x) =>
  [...FEEDS.values()].find((f) => f.address.startsWith(x))!,
);
/** `answer` null: no feed has a price for it. `error`: it couldn't be read, which says nothing about the token. */
export interface Row {
  token: Token;
  answer: PriceAnswer | null;
  error?: string;
}
/** Two companies, both with a price at most ten minutes old. A row that couldn't be read is never counted either way. */
export const twoFresh = (a: PriceAnswer | null) =>
  !!a &&
  a.age_seconds !== null &&
  a.age_seconds <= FRESH &&
  a.second_source?.age_seconds != null &&
  a.second_source.age_seconds <= FRESH;

export async function tokens(s: Sources): Promise<Token[]> {
  const seen = new Map<string, Token>();
  for (const list of await Promise.all(LISTS.map((f) => s.offers(f))))
    for (const t of list ?? []) if (!seen.has(keyOf(t))) seen.set(keyOf(t), t);
  return [...seen.values()];
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** No read on the board waits longer than this; a late one is shown as unread, not counted. */
export const READ_MS = 12_000;
/** `p`, or a labelled error after `ms`. */
export const within = <T>(p: Promise<T>, ms: number, what: string): Promise<T> =>
  Promise.race([p, wait(ms).then(() => Promise.reject(new Error(`${what}: no answer within ${ms / 1000} s`)))]);
/** Read again after a short pause, once: waiting out the endpoint's full minute stalled the board (29 Dec 2026). */
const AGAIN = new Set([429, 503, 504]);
/** One token through /api/price, asked with status=200 so that a failure is a labelled row and not a browser console error. */
export async function one(t: Token, get: typeof fetch = fetch, pause = wait): Promise<Row> {
  for (let i = 0; ; i++) {
    let status: number, body: (PriceAnswer & { http_status?: number; error?: string }) | null;
    try {
      const res = await within(
        get(`/api/price?asset=${encodeURIComponent(keyOf(t))}&status=200`, { signal: AbortSignal.timeout(READ_MS) }),
        READ_MS,
        "Read",
      );
      // A body that isn't an answer is one unread row, not the end of the board.
      body = await res.json().catch(() => null);
      status = body?.http_status ?? (res.status === 200 && !body ? 0 : res.status);
    } catch (e) {
      return { token: t, answer: null, error: (e as Error).message };
    }
    if (status === 200) return { token: t, answer: body };
    if (status === 404) return { token: t, answer: null };
    if (AGAIN.has(status) && i < 1) {
      await pause(5000);
      continue;
    }
    return {
      token: t,
      answer: null,
      error:
        status === 0 ? "The answer wasn't JSON" : status === 429 ? "HTTP 429, our endpoint was busy" : `HTTP ${status}`,
    };
  }
}
/** Rows arrive one by one through `got`, two at a time, so the endpoint's 60 a minute lasts. */
export async function board(list: Token[], got: (r: Row) => void, get: typeof fetch = fetch, pause = wait, at = 2) {
  let next = 0;
  await Promise.all(
    Array.from({ length: at }, async () => {
      while (next < list.length) got(await one(list[next++], get, pause));
    }),
  );
}
