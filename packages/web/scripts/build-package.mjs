// Packs the price check as one npm package that our own site serves, so npx can run it and nothing has to be on npm:
//   node scripts/build-package.mjs           writes public/firebreak-price-<version>.tgz and its .sha256
//   node scripts/build-package.mjs --check   builds it again and says if the committed file is this code
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { build } from "vite";

// npx keeps a package by its address, so other code needs another version.
const VERSION = "0.1.0", NAME = "firebreak-price", web = fileURLToPath(new URL("..", import.meta.url)), file = `${web}public/${NAME}-${VERSION}.tgz`;
const text = (path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");

const out = mkdtempSync(join(tmpdir(), "price-")), inside = new Set();
await build({
  root: web, logLevel: "warn", publicDir: false,
  ssr: { noExternal: true, target: "node" },
  build: { ssr: "src/cli/main.ts", outDir: out, emptyOutDir: true, target: "node22", minify: true, rollupOptions: { output: { entryFileNames: "cli.mjs", codeSplitting: false, banner: "#!/usr/bin/env node" } } },
  plugins: [{ name: "whose-code", generateBundle(_, files) {
    for (const f of Object.values(files)) for (const [id, m] of Object.entries(f.modules ?? {})) {
      const at = id.replaceAll("\\", "/").match(/^\0?(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
      if (at && m.renderedLength) inside.add(at);
    }
  } }],
});
const code = text(join(out, "cli.mjs"));
rmSync(out, { recursive: true });

// The licences of the packages whose code is inside ask to go along.
const licences = [...inside].map((dir) => {
  const p = JSON.parse(text(`${dir}/package.json`)), files = readdirSync(dir).filter((f) => /^(licen[cs]e|notice)/i.test(f)).sort();
  return `${p.name} ${p.version}, ${p.license ?? "licence not named"}\n\n${files.map((f) => text(`${dir}/${f}`).trim()).join("\n\n") || "No licence file in the package."}`;
}).sort();

const files = {
  "package.json": `${JSON.stringify({
    name: NAME, version: VERSION, description: "Is a price on Stellar's main network fit to use now? Reads only, no key", type: "module", bin: { [NAME]: "cli.mjs" }, license: "MIT",
    homepage: "https://firebreak-stellar.vercel.app", repository: { type: "git", url: "git+https://github.com/Dakshhhhh-ops/firebreak.git", directory: "packages/web/src/cli" }, engines: { node: ">=22" },
  }, null, 2)}\n`,
  "README.md": text(`${web}src/cli/README.md`),
  LICENSE: text(`${web}../../LICENSE`),
  "THIRD-PARTY.txt": `cli.mjs also holds code of these packages.\n\n${licences.join(`\n\n${"-".repeat(72)}\n\n`)}\n`,
  "cli.mjs": code,
};

/** A plain tar with fixed times and owners, so the same code always gives the same bytes. */
function tar(entries) {
  const parts = [];
  for (const [name, body] of Object.entries(entries)) {
    const data = Buffer.from(body), h = Buffer.alloc(512), oct = (n, len) => `${n.toString(8).padStart(len - 1, "0")}\0`;
    h.write(`package/${name}`, 0); h.write(oct(name.endsWith(".mjs") ? 0o755 : 0o644, 8), 100); h.write(oct(0, 8), 108); h.write(oct(0, 8), 116);
    h.write(oct(data.length, 12), 124); h.write(oct(499162500, 12), 136); h.write(" ".repeat(8), 148); h.write("0", 156); h.write("ustar\x0000", 257);
    h.write(`${h.reduce((a, b) => a + b, 0).toString(8).padStart(6, "0")}\0 `, 148);
    parts.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return Buffer.concat([...parts, Buffer.alloc(1024)]);
}
const packed = tar(files), sha = (b) => createHash("sha256").update(b).digest("hex");
if (process.argv.includes("--check")) {
  // The packing itself can differ between versions of Node. What is inside can't.
  const there = readFileSync(file), same = gunzipSync(there).equals(packed), named = text(`${file}.sha256`).split(" ")[0] === sha(there);
  if (!same) console.error(`${NAME}-${VERSION}.tgz is not this code. Run node scripts/build-package.mjs in packages/web, with a new version if the old one is online.`);
  if (!named) console.error("The .sha256 beside it names another file.");
  if (same && named) console.log(`ok: ${NAME}-${VERSION}.tgz is this code, sha256 ${sha(there)}`);
  process.exitCode = same && named ? 0 : 1;
} else {
  const tgz = gzipSync(packed, { level: 9 });
  writeFileSync(file, tgz);
  writeFileSync(`${file}.sha256`, `${sha(tgz)}  ${NAME}-${VERSION}.tgz\n`);
  console.log(`${file}, ${tgz.length} bytes, sha256 ${sha(tgz)}. Code of ${inside.size} packages is inside.`);
}
