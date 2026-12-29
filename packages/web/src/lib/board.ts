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
/** One token through /api/price. A busy answer (429, 504) is retried once after a short pause, then shown as unread: waiting out the endpoint's full minute stalled the board (29 Dec 2026). */
export async function one(t: Token, get: typeof fetch = fetch, pause = wait): Promise<Row> {
  for (let i = 0; ; i++) {
    let res: Response;
    try {
      res = await within(
        get(`/api/price?asset=${encodeURIComponent(keyOf(t))}`, { signal: AbortSignal.timeout(READ_MS) }),
        READ_MS,
        "Read",
      );
    } catch (e) {
      return { token: t, answer: null, error: (e as Error).message };
    }
    if (res.status === 200)
      // A body that isn't an answer is one unread row, not the end of the board.
      return res.json().then(
        (answer: PriceAnswer) => ({ token: t, answer }),
        () => ({ token: t, answer: null, error: "The answer wasn't JSON" }),
      );
    if (res.status === 404) return { token: t, answer: null };
    if ((res.status === 429 || res.status === 504) && i < 1) {
      await pause(Math.min(5, Number(res.headers.get("Retry-After")) || 5) * 1000);
      continue;
    }
    return {
      token: t,
      answer: null,
      error: res.status === 429 ? "HTTP 429, our endpoint was busy" : `HTTP ${res.status}`,
    };
  }
}
/** Rows arrive one by one through `got`, four at a time. */
export async function board(list: Token[], got: (r: Row) => void, get: typeof fetch = fetch, pause = wait, at = 4) {
  let next = 0;
  await Promise.all(
    Array.from({ length: at }, async () => {
      while (next < list.length) got(await one(list[next++], get, pause));
    }),
  );
}
