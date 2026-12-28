// Runs blocks of tries in workers. The blocks are handed out in order and every one that was begun is finished, so a run is always
// "seed s, tries 0 to n", and the same two numbers give the same result on every computer.
import { useSyncExternalStore } from "react";
import { getCodes, type Got } from "./codes.ts";
import type { Own, Verdict } from "./own.ts";
import { type ContractName } from "./settings.ts";
import { merge, type Tally } from "./tally.ts";
import type { Order } from "./worker.ts";
import type { Codes } from "./world.ts";

const BLOCK = 25;
export interface Run {
  stage: "files" | "running" | "stopping" | "over";
  seed: number;
  limit: number;
  /** Tries that have really run, and the time that took. */
  tries: number;
  ms: number;
  tally: Tally;
  workers: number;
  trouble?: string;
}
interface State {
  files: Record<ContractName, Got> | null;
  run: Run | null;
}
let state: State = { files: null, run: null };
const watching = new Set<() => void>();
const set = (news: Partial<State>) => {
  state = { ...state, ...news };
  watching.forEach((f) => f());
};
const setRun = (news: Partial<Run>) => set({ run: { ...state.run!, ...news } });
const subscribe = (f: () => void) => {
  watching.add(f);
  return () => {
    watching.delete(f);
  };
};
export const useRun = () =>
  useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );

export const words = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** One worker, asked one thing at a time. */
export class Hand {
  private w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  ask<T>(order: Order): Promise<T> {
    return new Promise((yes, no) => {
      this.w.onmessage = (e: MessageEvent<T>) => yes(e.data);
      this.w.onerror = (e) => {
        e.preventDefault();
        no(new Error(e.message || "The worker could not start."));
      };
      this.w.postMessage(order);
    });
  }
  end() {
    this.w.terminate();
  }
}

let files: Promise<Codes> | undefined;
/** Once for a visit. A failure is forgotten, so that the next press tries again. */
export const gotCodes = () =>
  (files ??= (async () => {
    const got = await getCodes();
    set({ files: got });
    const [lock, engine, pool] = await Promise.all(
      [got.lock, got.engine, got.pool].map((x) => WebAssembly.compile(x.bytes)),
    );
    return { lock, engine, pool };
  })().catch((e) => {
    files = undefined;
    throw e;
  }));

/** One core stays free for the page. More than eight workers would only cost memory. */
export const cores = () => Math.min(8, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
export const stop = () => {
  if (state.run?.stage === "running") setRun({ stage: "stopping" });
};
/** Resolves when the run is over, with what came out, also if it broke off. */
export async function attack(seed: number, limit: number): Promise<Run> {
  if (state.run && state.run.stage !== "over") return state.run;
  set({ run: { stage: "files", seed, limit, tries: 0, ms: 0, tally: {}, workers: 0 } });
  const hands: Hand[] = [];
  try {
    const c = await gotCodes();
    let next = 0,
      begun = 0;
    const work = async () => {
      const h = new Hand();
      hands.push(h);
      await h.ask({ codes: c });
      if (!begun) {
        begun = performance.now();
        setRun({ stage: "running" });
      }
      setRun({ workers: state.run!.workers + 1 });
      while (next < limit && state.run!.stage === "running") {
        const from = next,
          to = (next = Math.min(limit, from + BLOCK));
        const t = await h.ask<Tally>({ seed, from, to });
        setRun({
          tally: merge(state.run!.tally, t),
          tries: state.run!.tries + to - from,
          ms: performance.now() - begun,
        });
      }
    };
    await Promise.all(Array.from({ length: Math.min(cores(), Math.ceil(limit / BLOCK)) }, work));
    setRun({ stage: "over" });
  } catch (e) {
    setRun({ stage: "over", trouble: words(e) });
  } finally {
    hands.forEach((h) => h.end());
  }
  return state.run!;
}

let mine: Hand | undefined;
/** The visitor's own attack, in a worker that stays. */
export async function tryOwn(a: Own): Promise<Verdict> {
  const c = await gotCodes();
  if (!mine) {
    const h = new Hand();
    await h.ask({ codes: c });
    mine = h;
  }
  try {
    return await mine.ask<Verdict>({ own: a });
  } catch (e) {
    mine?.end();
    mine = undefined;
    throw e;
  }
}
