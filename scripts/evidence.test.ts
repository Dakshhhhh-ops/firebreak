// Every testnet transaction that the pages and deployments/*.json name is kept in deployments/evidence, so the proof outlives a
// testnet reset. Offline: each saved envelope is hashed again, and the saved result held against what the records and pages say.
//   node --test scripts/evidence.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { loadEvidence } from "./evidence.ts";
import { callOf, creationOf, deployedAt, saltFor, type ContractEntry } from "./lib.ts";

const ROOT = join(import.meta.dirname, ".."),
  DEPLOYMENTS = join(ROOT, "deployments");
const NETWORK_ID = createHash("sha256").update("Test SDF Network ; September 2015").digest();
const HASH = /(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/g,
  HEX = /^[0-9a-f]{64}$/;
const saved = loadEvidence(join(DEPLOYMENTS, "evidence"));

/** sha256 of the TransactionSignaturePayload (network id, envelope type, transaction), for each way the envelope's signatures can end. */
function txHashes(envelopeXdr: string, networkId = NETWORK_ID): string[] {
  const e = Buffer.from(envelopeXdr, "base64"),
    out: string[] = [];
  for (let n = 0; n < 20; n++) {
    // signatures: a count, then 72 bytes each (hint, length, 64-byte ed25519 signature)
    const at = e.length - 4 - 72 * n;
    if (at > 4 && e.readUInt32BE(at) === n)
      out.push(
        createHash("sha256")
          .update(Buffer.concat([networkId, e.subarray(0, at)]))
          .digest("hex"),
      );
  }
  return out;
}

// Hashes that name code, not a transaction: the sha256 of each wasm file, and every record's wasm_sha256.
const code = new Set<string>();
for (const dir of [
  "deployments/wasm",
  ...readdirSync(join(ROOT, "vendor"), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => `vendor/${d.name}`),
])
  for (const f of readdirSync(join(ROOT, dir)).filter((f) => f.endsWith(".wasm")))
    code.add(
      createHash("sha256")
        .update(readFileSync(join(ROOT, dir, f)))
        .digest("hex"),
    );
const jsons = readdirSync(DEPLOYMENTS, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".json"));
for (const f of jsons)
  for (const m of readFileSync(join(DEPLOYMENTS, f), "utf8").matchAll(/"wasm[a-z0-9_]*": "([0-9a-f]{64})"/g))
    code.add(m[1]);

// Every transaction hash named: on the pages (except those linked on mainnet) and in deployments/*.json.
const named = new Map<string, string>();
const pages = [
  "README.md",
  "JUDGE.md",
  "CLAIMS.md",
  ...readdirSync(join(ROOT, "docs"))
    .filter((f) => f.endsWith(".md"))
    .map((f) => `docs/${f}`),
];
for (const p of pages)
  readFileSync(join(ROOT, p), "utf8")
    .split("\n")
    .forEach((line, i) => {
      for (const [h] of line.matchAll(HASH))
        if (!code.has(h) && !new RegExp(`(explorer/public/tx/|//horizon\\.stellar\\.org/transactions/)${h}`).test(line))
          named.set(h, `${p}:${i + 1}`);
    });
const top = jsons
  .filter((f) => !/[\\/]/.test(f))
  .map((f) => [f, JSON.parse(readFileSync(join(DEPLOYMENTS, f), "utf8"))] as const);
// Mainnet hashes in the records: in an object marked network mainnet, or under february_* (February's attack was on mainnet).
const addNamed = (o: unknown, f: string, key = ""): void => {
  if (typeof o === "string")
    for (const [h] of key.startsWith("february") ? [] : o.matchAll(HASH))
      if (!code.has(h)) named.set(h, `deployments/${f}`);
  if (o && typeof o === "object" && (o as { network?: string }).network !== "mainnet")
    for (const [k, v] of Object.entries(o)) addNamed(v, f, Array.isArray(o) ? key : k);
};
for (const [f, o] of top) addNamed(o, f);

test("every named testnet transaction has a saved copy", () => {
  const missing = [...named].filter(([h]) => !saved.has(h)).map(([h, where]) => `${h} (${where})`);
  assert.equal(named.size > 1000, true);
  assert.deepEqual(missing, []);
});

test("every saved envelope hashes to its transaction on testnet", () => {
  const wrong = [...saved.values()].filter((e) => !txHashes(e.envelopeXdr).includes(e.hash)).map((e) => e.hash);
  assert.equal(saved.size > 1000, true);
  assert.deepEqual(wrong, []);
  const [one] = saved.values(); // the check must tell networks apart
  assert.equal(
    txHashes(
      one.envelopeXdr,
      createHash("sha256").update("Public Global Stellar Network ; September 2015").digest(),
    ).includes(one.hash),
    false,
  );
});

test("every saved result is what the records say: succeeded or failed, and in which ledger", () => {
  const wrong: string[] = [];
  const walk = (o: unknown, f: string): void => {
    if (!o || typeof o !== "object") return;
    const x = o as Record<string, unknown>,
      h = [x.hash, x.tx].find((v): v is string => typeof v === "string" && HEX.test(v));
    const e = h && x.network !== "mainnet" ? saved.get(h) : undefined;
    if (e && typeof x.ok === "boolean" && (e.status === "SUCCESS") !== x.ok)
      wrong.push(`${h} ${e.status}, ${f} says ok ${x.ok}`);
    if (e && typeof x.ledger === "number" && e.ledger !== x.ledger)
      wrong.push(`${h} in ledger ${e.ledger}, ${f} says ${x.ledger}`);
    Object.values(x).forEach((v) => walk(v, f));
  };
  for (const [f, o] of top) walk(o, f);
  assert.deepEqual(wrong, []);
});

// lib.ts's creationOf works the address out from the envelope alone, so a wrong network id or preimage shows as another address.
test("every contract the records list was made by its saved transaction, at that address and with that code", () => {
  const wrong: string[] = [];
  let made = 0;
  for (const [f, o] of top)
    for (const [name, c] of Object.entries<ContractEntry>(o.contracts ?? {})) {
      const e = c?.tx ? saved.get(c.tx) : undefined;
      if (!e) continue;
      const created = creationOf(e.envelopeXdr);
      // Pools come from Blend's factory (a call to `deploy`), and a token's contract from its asset (CreateContract): creationOf reads neither.
      if (!created) {
        if (!["deploy", "CreateContract"].includes(callOf(e.envelopeXdr).call))
          wrong.push(`${f} ${name}: ${c.tx} made no contract`);
        continue;
      }
      if (created.id !== c.id || (c.wasm_sha256 && created.wasm !== c.wasm_sha256))
        wrong.push(`${f} ${name}: ${c.tx} made ${created.id} from ${created.wasm}`);
      made++;
    }
  assert.equal(made > 50, true);
  assert.deepEqual(wrong, []);
});

test("the lock and its owner sit where saltFor says, so a run can name the owner before it exists", () => {
  const at = (f: string) => top.find(([name]) => name === f)![1];
  const delay = at("testnet-owner-delay.json"),
    multisig = at("testnet-multisig-owner.json");
  assert.equal(deployedAt(delay.accounts.maker, saltFor(delay.salt, "lock")), delay.contracts.lock.id);
  assert.equal(deployedAt(delay.accounts.maker, saltFor(delay.salt, "delay")), delay.contracts.owner_delay.id);
  assert.equal(deployedAt(multisig.accounts.maker, saltFor(multisig.salt, "lock")), multisig.contracts.lock.id);
});

test("the pages' claims hold on the saved copies alone (verify-claims --offline)", () => {
  const r = spawnSync(process.execPath, [join(ROOT, "scripts/verify-claims.ts"), "--offline"], { encoding: "utf8" });
  assert.equal(
    r.status,
    0,
    r.stdout
      .split("\n")
      .filter((l) => l.startsWith("FAIL"))
      .join("\n") + r.stderr,
  );
});
