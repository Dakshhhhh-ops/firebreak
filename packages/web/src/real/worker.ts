// Runs the copy away from the page. The files come from this site, and each has to have the hash that its contract has on the network.
import data from "../generated/realpool.json";
import { hex } from "../lib/helpers.ts";
import { CONTRACTS } from "../lab/settings.ts";
import type { Codes, Copy } from "./copy.ts";
import { type Days, runAll } from "./loans.ts";
import { type Lie, story } from "./scene.ts";

const copy = data as unknown as Copy;
/** docs/OUTSIDE-CHECKS.md says how to build this one yourself. */
const SWITCH = "0ac9700246d7326e366e81c35fe4975716465bff3720c3fedc10160d6c078b51";
const HASHES: Record<keyof Codes, string> = {
  ...copy.code,
  engine: CONTRACTS.engine.sha256,
  lock: CONTRACTS.lock.sha256,
  switch: SWITCH,
};

async function file(name: string, want: string) {
  const r = await fetch(`/contracts/${name}.wasm`);
  if (!r.ok) throw new Error("A file of this page didn't arrive.");
  const bytes = await r.arrayBuffer(),
    hash = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  if (hash !== want) throw new Error("A contract file has another hash than the one on the network, so it is not run.");
  return WebAssembly.compile(bytes);
}
let codes: Promise<Codes> | undefined;
const getCodes = () =>
  (codes ??= Promise.all(Object.entries(HASHES).map(async ([n, h]) => [n, await file(n, h)]))
    .then((all) => Object.fromEntries(all) as Codes)
    .catch((e) => {
      codes = undefined;
      throw e;
    }));

const page = self as unknown as {
  onmessage: (e: MessageEvent<{ lie: Lie; books?: Copy } | { days: Days }>) => void;
  postMessage: (x: unknown) => void;
};
page.onmessage = async ({ data: m }) => {
  try {
    const codes = await getCodes();
    // The real loans always run on the dated copy: they are from the days before it.
    page.postMessage(
      "days" in m
        ? { without: runAll(codes, copy, m.days, false), locked: runAll(codes, copy, m.days, true) }
        : { story: story(codes, m.books ?? copy, m.lie) },
    );
  } catch (e) {
    page.postMessage({ trouble: e instanceof Error ? e.message : String(e) });
  }
};
