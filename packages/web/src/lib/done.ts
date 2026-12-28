// What this browser has finished on the site, and the guided tour. Kept in the browser, sent nowhere.
import { useSyncExternalStore } from "react";

/** txs: hashes on the test network, the ones that show the result. */
export interface Done {
  result: string;
  at: number;
  txs: string[];
}
interface Kept {
  done: Record<string, Done>;
  tour: boolean;
}

const KEY = "firebreak.run";
const isDone = (d: unknown): d is Done =>
  typeof (d as Done)?.result === "string" &&
  Number.isFinite((d as Done).at) &&
  Array.isArray((d as Done).txs) &&
  (d as Done).txs.every((h) => /^[0-9a-f]{64}$/.test(h));
/** What another version of the site or another program has written there must not break the page. */
export function read(text: string | null): Kept {
  try {
    const k = JSON.parse(text ?? "") as Partial<Kept> | null;
    return {
      done: Object.fromEntries(Object.entries(k?.done ?? {}).filter(([, d]) => isDone(d))),
      tour: k?.tour === true,
    };
  } catch {
    return { done: {}, tour: false };
  }
}
const load = () => {
  try {
    return read(localStorage.getItem(KEY));
  } catch {
    return read(null);
  }
};
let kept = load();
const watching = new Set<() => void>();
function keep(news: Partial<Kept>) {
  kept = { ...kept, ...news };
  // A browser that keeps nothing still shows the marks until the page is closed.
  try {
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {}
  watching.forEach((f) => f());
}

/** Call this when a visitor has finished what a page is for, with what came out, in a few words: finish("open", "You opened a pool with our lock", [hash]). */
export const finish = (step: string, result: string, txs: string[] = []) =>
  keep({ done: { ...load().done, ...kept.done, [step]: { result, at: Date.now(), txs } } });
const running = new Set<string>();
/** A run on the test network goes on while its visitor looks at other pages, and is gone when the site is loaded again. So its page says here when one starts and ends. */
export const going = (page: string, on: boolean) => void (on ? running.add(page) : running.delete(page));
/** The page of a run that isn't over. */
export const stillGoing = (): string | undefined => [...running][0];
export const touring = (tour: boolean) => keep({ tour });
export const forget = () => keep({ done: {}, tour: false });

const subscribe = (f: () => void) => {
  const other = (e: StorageEvent) => {
    if (e.key === KEY || e.key === null) {
      kept = load();
      f();
    }
  };
  watching.add(f);
  addEventListener("storage", other);
  return () => {
    watching.delete(f);
    removeEventListener("storage", other);
  };
};
export const useKept = () =>
  useSyncExternalStore(
    subscribe,
    () => kept,
    () => kept,
  );
