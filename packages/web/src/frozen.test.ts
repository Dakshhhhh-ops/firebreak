// Six files that must stay as they are, byte for byte. A published rule (eval/forward/rule.json) holds the hash of decide.ts,
// and saved comparisons with Stellar's own host hold that of the other five (scripts/browser-tests/stand-in.ts). .prettierignore names them too.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const FROZEN = {
  "lib/decide.ts": "12b1ae292f50f8d8d6cb7defcfe857b986c5f59a6705c986b5be2f3ba3b975e2",
  "test/attack.ts": "f4de113ee26f313c6aa401038d5cf158dc756151ec1f1263b504827fc582ac66",
  "test/checks.ts": "edb86bbeb89d08c85d59623be95a2f7dd6ad16891c3567542f97aa0a54259742",
  "test/host.ts": "95435349318139ef4b9db43741a8fdbf02d1a1ef8d7c76cdfcc5b7fa00e864e4",
  "test/settings.ts": "6eec4609cec85002450bf134f1abe69dc17e3c08ceb4a351b78ffa4088648c1c",
  "test/world.ts": "6799d4c96c8bd805e42c48e34b54b9a83a38e51af80ccf611847282ef6e82cab",
};

test("the frozen files are unchanged, and the formatter leaves them alone", () => {
  const text = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8").replaceAll("\r", "");
  const files = Object.keys(FROZEN);
  expect(Object.fromEntries(files.map((f) => [f, createHash("sha256").update(text(f)).digest("hex")]))).toEqual(FROZEN);
  expect(files.filter((f) => !text("../.prettierignore").split("\n").includes(`src/${f}`))).toEqual([]);
});
