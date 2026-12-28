// Runs the package with npx from a new, empty folder, as a stranger would, and compares each exit code with the answer. Asks mainnet.
//   node scripts/try-package.mjs                                          the file in public/, through a web server on this computer
//   node scripts/try-package.mjs https://firebreak-stellar.vercel.app     the file that is online
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const shelf = new URL("../public/", import.meta.url), name = readdirSync(shelf).find((f) => /^firebreak-price-.*\.tgz$/.test(f));
const server = createServer((q, r) => { const f = q.url.slice(1); if (f === name || f === `${name}.sha256`) r.end(readFileSync(new URL(f, shelf))); else { r.statusCode = 404; r.end(); } });
let site = process.argv[2];
if (!site) { await new Promise((ok) => server.listen(0, "127.0.0.1", ok)); site = `http://127.0.0.1:${server.address().port}`; }

const get = async (path) => { const r = await fetch(`${site}/${path}`); assert.equal(r.status, 200, path); return Buffer.from(await r.arrayBuffer()); };
assert.equal(createHash("sha256").update(await get(name)).digest("hex"), String(await get(`${name}.sha256`)).split(" ")[0], "the published hash");

const cwd = mkdtempSync(join(tmpdir(), "empty-"));
// On Windows npx is a script that only a shell can start. The arguments are ours, so nothing in them needs quoting.
const npx = (...args) => new Promise((ok, no) => {
  const p = spawn(["npx", "--yes", `${site}/${name}`, ...args].join(" "), { cwd, shell: true, stdio: ["ignore", "pipe", "inherit"] });
  let out = "";
  p.stdout.on("data", (d) => { out += d; }); p.on("error", no); p.on("close", (code) => ok({ code, out: out.trim() }));
});
try {
  assert.equal((await npx("--help")).code, 0);
  assert.equal((await npx("--wrong", "XLM")).code, 2);
  let r, a;
  for (let i = 0; i < 4; i++) {
    r = await npx("XLM", "--json"); a = JSON.parse(r.out);
    if (a.reason !== "read_failed") break;
    await new Promise((ok) => setTimeout(ok, 5000));
  }
  assert.notEqual(a.reason, "read_failed", "mainnet could not be read four times");
  assert.equal(r.code, { ok: 0, would_stop: 1, cannot_judge: 2 }[a.verdict]);
  assert.ok(Number(a.price) > 0);
  assert.deepEqual(readdirSync(cwd), [], "it left files behind");
  console.log(`ok on ${process.platform}, Node ${process.version}: XLM is "${a.verdict}" at ledger ${a.ledger}, exit code ${r.code}. The published hash is right, nothing left behind.`);
} finally {
  rmSync(cwd, { recursive: true, force: true });
  server.close();
}
