// Bundles one entry with everything it imports into one file, so the package needs nothing installed:
//   node build.mjs          writes dist/cli.mjs and dist/THIRD-PARTY.txt
// packages/mcp/build.mjs uses bundle() too. It needs packages/web/src/generated (npm run data in packages/web), made here if missing.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const web = fileURLToPath(new URL("../web/", import.meta.url));
const text = (path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");

export async function bundle(root, entry, name) {
  if (!existsSync(`${web}src/generated/thresholds.json`))
    execFileSync(process.execPath, ["scripts/build-data.mjs"], { cwd: web, stdio: "inherit" });
  const inside = new Set();
  await build({
    root,
    configFile: false,
    logLevel: "warn",
    publicDir: false,
    resolve: { dedupe: ["@stellar/stellar-sdk"] },
    ssr: { noExternal: true, target: "node" },
    build: {
      ssr: entry,
      outDir: "dist",
      emptyOutDir: true,
      target: "node22",
      minify: true,
      rollupOptions: { output: { entryFileNames: name, codeSplitting: false, banner: "#!/usr/bin/env node" } },
    },
    plugins: [
      {
        name: "whose-code",
        generateBundle(_, files) {
          for (const f of Object.values(files))
            for (const [id, m] of Object.entries(f.modules ?? {})) {
              const at = id.replaceAll("\\", "/").match(/^\0?(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
              if (at && m.renderedLength) inside.add(at);
            }
        },
      },
    ],
  });
  // The licences of the packages whose code is inside ask to go along.
  const licences = [...inside]
    .map((dir) => {
      const p = JSON.parse(text(`${dir}/package.json`)),
        files = readdirSync(dir)
          .filter((f) => /^(licen[cs]e|notice)/i.test(f))
          .sort();
      return `${p.name} ${p.version}, ${p.license ?? "licence not named"}\n\n${files.map((f) => text(`${dir}/${f}`).trim()).join("\n\n") || "No licence file in the package."}`;
    })
    .sort();
  writeFileSync(
    `${root}/dist/THIRD-PARTY.txt`,
    `dist/${name} also holds code of these packages.\n\n${licences.join(`\n\n${"-".repeat(72)}\n\n`)}\n`,
  );
  console.log(`dist/${name}: code of ${inside.size} packages inside`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  await bundle(fileURLToPath(new URL(".", import.meta.url)), "src/bin.ts", "cli.mjs");
