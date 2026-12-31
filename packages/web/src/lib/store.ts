// Browser storage that may be missing or throw (private windows, blocked cookies), and listeners for module-level state.
// What is kept is only a convenience, so a storage that fails reads as empty and the page goes on.

type Reads = Pick<Storage, "getItem"> | null | undefined;
type Writes = Pick<Storage, "setItem"> | null | undefined;

/** localStorage, or undefined where even looking at it throws. */
export const local = (): Storage | undefined => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};
/** sessionStorage, or undefined where even looking at it throws. */
export const session = (): Storage | undefined => {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
};

/** The text kept under key, or null if there is none or it can't be read. */
export function safeGet(key: string, store: Reads = local()): string | null {
  try {
    return store?.getItem(key) ?? null;
  } catch {
    return null;
  }
}
/** Keeps text under key. False if the browser didn't keep it. */
export function safeSet(key: string, text: string, store: Writes = local()): boolean {
  try {
    if (!store) return false;
    store.setItem(key, text);
    return true;
  } catch {
    return false;
  }
}
/** Forgets key. Nothing happens if the storage can't be reached. */
export function safeRemove(key: string, store: Pick<Storage, "removeItem"> | undefined = local()) {
  try {
    store?.removeItem(key);
  } catch {
    /* nothing was kept */
  }
}

/** The listeners of one piece of module-level state, in the shape useSyncExternalStore wants. */
export function listeners() {
  const watching = new Set<() => void>();
  return {
    subscribe: (f: () => void) => {
      watching.add(f);
      return () => void watching.delete(f);
    },
    notify: () => watching.forEach((f) => f()),
  };
}
