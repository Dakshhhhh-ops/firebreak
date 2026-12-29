// The board on #/price: every token that the four feeds with a list price, each judged now by the same check as one token. Read only.
import { type Checked, FEEDS, keyOf, type Sources, type Token } from "./sources";

/** Our check refuses a price or a second source older than this. */
export const FRESH = 600;
const LISTS = ["CAFJZQ", "CALI2B", "CBMGLK", "CBKGPW"].map((x) =>
  [...FEEDS.values()].find((f) => f.address.startsWith(x))!,
);
export interface Row {
  token: Token;
  checked: Checked | null;
  error?: string;
}
/** Two companies, both with a price at most ten minutes old. */
export const twoFresh = (c: Checked | null) =>
  !!c &&
  c.judged.age_seconds !== null &&
  c.judged.age_seconds <= FRESH &&
  c.second?.age_seconds != null &&
  c.second.age_seconds <= FRESH;

export async function tokens(s: Sources): Promise<Token[]> {
  const seen = new Map<string, Token>();
  for (const list of await Promise.all(LISTS.map((f) => s.offers(f))))
    for (const t of list ?? []) if (!seen.has(keyOf(t))) seen.set(keyOf(t), t);
  return [...seen.values()];
}
/** Rows arrive one by one through `got`, a few at a time, so the public server isn't flooded. A row that failed says so and counts as unread. */
export async function board(s: Sources, got: (r: Row, i: number) => void, list?: Token[], at = 4) {
  const all = list ?? (await tokens(s));
  let next = 0;
  await Promise.all(
    Array.from({ length: at }, async () => {
      while (next < all.length) {
        const i = next++;
        try {
          const token = await s.token(keyOf(all[i])),
            c = await s.check(token);
          got({ token, checked: c === "no feed" ? null : c }, i);
        } catch (e) {
          got({ token: all[i], checked: null, error: (e as Error).message }, i);
        }
      }
    }),
  );
  return all.length;
}
