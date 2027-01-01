// scripts/evidence.ts: saved transactions in deployments/evidence read back unchanged, and a second, different record of one hash is refused.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { loadEvidence, saveEvidence, type Evidence } from "../../../scripts/evidence.ts";

const made = (hash: string, ledger = 1): Evidence => ({
  hash,
  status: "SUCCESS",
  ledger,
  createdAt: "1",
  envelopeXdr: "a",
  resultXdr: "b",
  resultMetaXdr: "c",
  diagnosticEventsXdr: ["d"],
});

test("saved transactions come back as they were, and two different records of one are refused", () => {
  const folder = join(mkdtempSync(join(tmpdir(), "evidence-")), "evidence");
  try {
    expect(loadEvidence(folder).size).toBe(0);
    const all = [made("a1"), made("a2"), made("b1")];
    for (const e of all) saveEvidence(folder, e);
    saveEvidence(folder, all[0]); // the same again is no second record
    writeFileSync(join(folder, "c1.json"), JSON.stringify(made("c1"), null, 2) + "\n"); // the older form
    expect([...loadEvidence(folder).values()]).toEqual([...all, made("c1")]);
    saveEvidence(folder, made("b1", 2));
    expect(() => loadEvidence(folder)).toThrow("two different records of b1");
  } finally {
    rmSync(join(folder, ".."), { recursive: true });
  }
});
