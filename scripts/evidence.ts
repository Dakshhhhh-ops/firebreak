// What the network returned for each recorded transaction: one line of JSON each, in <folder>/<first character of its hash>.jsonl.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export interface Evidence {
  hash: string;
  status: string;
  ledger: number;
  createdAt: string;
  envelopeXdr: string;
  resultXdr: string;
  resultMetaXdr: string;
  diagnosticEventsXdr: string[];
}

/** Every saved transaction of a folder, by hash. */
export function loadEvidence(folder: string): Map<string, Evidence> {
  const all = new Map<string, Evidence>();
  for (const f of existsSync(folder) ? readdirSync(folder) : []) {
    const text = readFileSync(join(folder, f), "utf8");
    for (const one of f.endsWith(".jsonl") ? text.trimEnd().split("\n") : [text]) {
      // until 28 Dec 2026 each had its own .json
      const e: Evidence = JSON.parse(one),
        before = all.get(e.hash);
      if (before && JSON.stringify(before) !== JSON.stringify(e))
        throw new Error(`two different records of ${e.hash} in ${folder}`);
      all.set(e.hash, e);
    }
  }
  return all;
}

export function saveEvidence(folder: string, e: Evidence): void {
  mkdirSync(folder, { recursive: true });
  appendFileSync(join(folder, `${e.hash[0]}.jsonl`), JSON.stringify(e) + "\n");
}
