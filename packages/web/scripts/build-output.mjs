// Packs the built site and the four functions of src/api (Vercel allows 12) in Vercel's Build Output format (v3), so each function is one plain file with nothing left to install.
// On Vercel it goes where Vercel looks for it, .vercel/output in the repo root. Anywhere else it goes to packages/web/.output, which is ignored.
// https://vercel.com/docs/build-output-api
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const web = fileURLToPath(new URL("..", import.meta.url));
const out = process.env.VERCEL ? fileURLToPath(new URL("../../../.vercel/output/", import.meta.url)) : `${web}.output/`;
rmSync(out, { recursive: true, force: true });

for (const name of ["verdict", "account", "price", "status"]) {
  const fn = `${out}functions/api/${name}.func/`;
  mkdirSync(fn, { recursive: true });
  await build({
    root: web, logLevel: "warn", publicDir: false,
    ssr: { noExternal: true, target: "node" },
    build: { ssr: `src/api/${name}.ts`, outDir: fn, emptyOutDir: false, target: "node22", minify: true, rollupOptions: { output: { entryFileNames: "index.mjs", codeSplitting: false } } },
  });
  writeFileSync(`${fn}.vc-config.json`, JSON.stringify({ runtime: "nodejs22.x", handler: "index.mjs", launcherType: "Nodejs", shouldAddHelpers: false, maxDuration: 30 }));
}
cpSync(`${web}dist`, `${out}static`, { recursive: true });
writeFileSync(`${out}config.json`, JSON.stringify({ version: 3, routes: [{ handle: "filesystem" }] }));
