// Builds packages/sdk/src, untouched, into dist: JavaScript and type files with the same exports. node build.mjs
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

rmSync(new URL("dist", import.meta.url), { recursive: true, force: true });
const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
execFileSync(process.execPath, [tsc, "-p", "tsconfig.build.json"], {
  cwd: new URL(".", import.meta.url),
  stdio: "inherit",
});
// tsc rewrites "./chain.ts" to "./chain.js" in JavaScript only. The type files must point at what is shipped too.
for (const f of readdirSync(new URL("dist", import.meta.url)).filter((f) => f.endsWith(".d.ts"))) {
  const at = new URL(`dist/${f}`, import.meta.url);
  writeFileSync(at, readFileSync(at, "utf8").replace(/(from\s+['"]\.\/[\w-]+)\.ts(['"])/g, "$1.js$2"));
}
console.log(`dist: ${readdirSync(new URL("dist", import.meta.url)).length} files`);
