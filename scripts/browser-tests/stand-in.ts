import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
/** One hash over the files that a comparison is about. If one of them changes, the comparison has to run again. */
export function standIn(): string {
  const h = createHash("sha256");
  for (const f of ["host", "world", "attack", "checks", "settings"])
    h.update(readFileSync(new URL(`../../packages/web/src/lab/${f}.ts`, import.meta.url), "utf8").replaceAll("\r", ""));
  return h.digest("hex");
}
