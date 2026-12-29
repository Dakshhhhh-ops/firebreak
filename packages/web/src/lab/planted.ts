// Our tests against a lock with a mistake that we planted: scripts/browser-tests/build-planted.ts builds them, pack-planted.ts packs them.
import { hex } from "../lib/helpers.ts";
import { gotCodes, Hand, words } from "./run.ts";
import type { Codes } from "./world.ts";

/** One line of public/planted/list.json. `terminal`: the test that noticed this mistake outside the browser. */
export interface Planted {
  id: string;
  what: "lock" | "engine";
  harm: string;
  from: string;
  to: string;
  sha256: string;
  terminal: string | null;
}
/** `test`: the one that noticed it, in try `tries`. Null: none did in so many tries. */
export interface Noticed {
  tries: number;
  test: string | null;
  said: string | null;
  trouble?: string;
}
/** Every one of our 14 tests a hundred times. */
export const TRIES = 1400;
const BLOCK = 28;

let list: Promise<Planted[]> | undefined;
export const getList = () =>
  (list ??= fetch("/planted/list.json")
    .then((r) => {
      if (!r.ok) throw new Error("The list of mistakes didn't load.");
      return r.json() as Promise<Planted[]>;
    })
    .catch((e) => {
      list = undefined;
      throw e;
    }));

export async function broken(p: Planted): Promise<WebAssembly.Module> {
  const r = await fetch(`/planted/${p.id}.gz`);
  if (!r.ok) throw new Error("This broken file didn't load.");
  let bytes = await r.arrayBuffer();
  // Some servers say that the file is packed. Then the browser has unpacked it already.
  if (new DataView(bytes).getUint16(0) === 0x1f8b)
    bytes = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  const sha = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  if (sha !== p.sha256) throw new Error("This broken file is not the one in our list.");
  return WebAssembly.compile(bytes);
}

/** Runs the tests against one lock until one of them notices something. `p` null: against the real one. */
export async function examine(
  p: Planted | null,
  seed: number,
  signal: AbortSignal,
  news: (tries: number) => void = () => {},
): Promise<Noticed> {
  let hand: Hand | undefined,
    tries = 0;
  try {
    const real = await gotCodes(),
      codes: Codes = p ? { ...real, [p.what]: await broken(p) } : real;
    hand = new Hand();
    await hand.ask({ codes });
    while (tries < TRIES && !signal.aborted) {
      const f = await hand.ask<{ n: number; test: string; said: string } | null>({
        check: { seed, from: tries, to: tries + BLOCK },
      });
      if (f) return { tries: f.n + 1, test: f.test, said: f.said };
      news((tries += BLOCK));
    }
    return { tries, test: null, said: null };
  } catch (e) {
    return { tries, test: null, said: null, trouble: words(e) };
  } finally {
    hand?.end();
  }
}
