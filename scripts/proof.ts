// Checks every contract ID and transaction hash in README.md against the public Stellar network, one line each: ok or fail.
//   npm run proof                  README.md and docs/MORE.md
//   npm run proof -- docs/X.md     other files
// Needs no key, no install and no make: only Node 24 and its own fetch. Reads only; sends nothing.
// A link to stellar.expert says which network (testnet or public); a bare ID is looked up on testnet, then on the public network.
// A bare 64-character hex that is no transaction passes only if it is the sha256 of a file in deployments/wasm.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";

type Net = "testnet" | "public";
const HORIZON: Record<Net, string> = {
  testnet: "https://horizon-testnet.stellar.org",
  public: "https://horizon.stellar.org",
};
const RPC: Record<Net, string> = {
  testnet: process.env.TESTNET_RPC ?? "https://soroban-testnet.stellar.org",
  public: process.env.MAINNET_RPC ?? "https://rpc.lightsail.network",
};
const LIMIT = 4; // requests side by side, so the public servers are not flooded

async function ask(url: string, body?: unknown): Promise<{ status: number; json: any }> {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, {
        signal: AbortSignal.timeout(20_000),
        ...(body
          ? { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }
          : {}),
      });
      if ((r.status === 429 || r.status >= 500) && attempt < 3) {
        await new Promise((ok) => setTimeout(ok, 2000 * (attempt + 1)));
        continue;
      }
      return { status: r.status, json: await r.json().catch(() => null) };
    } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise((ok) => setTimeout(ok, 2000 * (attempt + 1)));
    }
  }
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** The 32 bytes inside a C... or G... address. */
function strkey(id: string): Buffer {
  let bits = 0,
    value = 0;
  const out: number[] = [];
  for (const c of id) {
    value = (value << 5) | B32.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      out.push((value >> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out.slice(1, 33)); // version byte first, two bytes of checksum last
}
/** LedgerKey of a contract's instance, in XDR: CONTRACT_DATA, contract address, LEDGER_KEY_CONTRACT_INSTANCE, PERSISTENT. */
function instanceKey(id: string): string {
  const int = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeInt32BE(n);
    return b;
  };
  return Buffer.concat([int(6), int(1), strkey(id), int(20), int(1)]).toString("base64");
}

async function tx(net: Net, hash: string): Promise<string | null> {
  const h = await ask(`${HORIZON[net]}/transactions/${hash}`);
  if (h.status === 200)
    return `ledger ${h.json.ledger}, ${h.json.successful ? "succeeded" : "failed on the ledger (as recorded)"}`;
  const r = await ask(RPC[net], { jsonrpc: "2.0", id: 1, method: "getTransaction", params: { hash } });
  const s = r.json?.result?.status;
  return s === "SUCCESS" || s === "FAILED"
    ? `ledger ${r.json.result.ledger}, ${s === "SUCCESS" ? "succeeded" : "failed on the ledger (as recorded)"}`
    : null;
}
async function contract(net: Net, id: string): Promise<string | null> {
  const r = await ask(RPC[net], {
    jsonrpc: "2.0",
    id: 1,
    method: "getLedgerEntries",
    params: { keys: [instanceKey(id)] },
  });
  if (r.json?.error) throw new Error(r.json.error.message);
  const entry = r.json?.result?.entries?.[0];
  if (!entry) return null;
  // LedgerEntryData: 56 bytes of type, ext, address and key, then the instance's executable; a wasm one is followed by its hash.
  const b = Buffer.from(entry.xdr, "base64");
  return b.readInt32BE(56) === 0
    ? `code ${b.subarray(60, 92).toString("hex").slice(0, 16)}`
    : "built-in token contract";
}
async function account(net: Net, id: string): Promise<string | null> {
  const h = await ask(`${HORIZON[net]}/accounts/${id}`);
  return h.status === 200 ? `sequence ${h.json.sequence}` : null;
}

const wasm = new Set(
  existsSync("deployments/wasm")
    ? readdirSync("deployments/wasm")
        .filter((f) => f.endsWith(".wasm"))
        .map((f) =>
          createHash("sha256")
            .update(readFileSync(`deployments/wasm/${f}`))
            .digest("hex"),
        )
    : [],
);

type Item = { kind: "tx" | "contract" | "account" | "hex"; id: string; net: Net | null; where: string };
const items = new Map<string, Item>();
for (const file of process.argv.slice(2).length ? process.argv.slice(2) : ["README.md", "docs/MORE.md"]) {
  const text = readFileSync(file, "utf8");
  const lineOf = (i: number) => `${file}:${text.slice(0, i).split("\n").length}`;
  for (const m of text.matchAll(
    /stellar\.expert\/explorer\/(testnet|public)\/(tx|contract|account)\/([A-Za-z0-9]+)/g,
  )) {
    const key = `${m[1]} ${m[3]}`;
    if (!items.has(key))
      items.set(key, { kind: m[2] as Item["kind"], id: m[3], net: m[1] as Net, where: lineOf(m.index) });
  }
  const linked = new Set([...items.values()].map((i) => i.id));
  for (const m of text.matchAll(/\b(C[A-Z2-7]{55}|G[A-Z2-7]{55}|[0-9a-f]{64})\b/g)) {
    if (linked.has(m[1]) || [...items.values()].some((i) => i.id === m[1])) continue;
    items.set(`? ${m[1]}`, {
      kind: m[1][0] === "C" ? "contract" : m[1][0] === "G" ? "account" : "hex",
      id: m[1],
      net: null,
      where: lineOf(m.index),
    });
  }
}

async function check(i: Item): Promise<[boolean, string]> {
  const nets: Net[] = i.net ? [i.net] : ["testnet", "public"];
  try {
    for (const net of nets) {
      const found =
        i.kind === "contract"
          ? await contract(net, i.id)
          : i.kind === "account"
            ? await account(net, i.id)
            : await tx(net, i.id);
      if (found) return [true, `${net} ${i.kind === "hex" ? "tx" : i.kind} ${i.id}: ${found}`];
    }
    if (i.kind === "hex" && wasm.has(i.id)) return [true, `code hash ${i.id}: sha256 of a file in deployments/wasm`];
    return [false, `${i.kind} ${i.id}: not found on ${nets.join(" or ")}`];
  } catch (e) {
    return [false, `${i.kind} ${i.id}: no answer (${(e as Error).message})`];
  }
}

const all = [...items.values()],
  results: [boolean, string][] = new Array(all.length);
let next = 0;
await Promise.all(
  Array.from({ length: LIMIT }, async () => {
    while (next < all.length) {
      const n = next++;
      results[n] = await check(all[n]);
    }
  }),
);
results.forEach(([ok, line], n) => console.log(`${ok ? "ok  " : "FAIL"} ${line}  (${all[n].where})`));
const good = results.filter(([ok]) => ok).length;
console.log(`\n${good} of ${all.length} ok, ${all.length - good} failed. Read through public Horizon and RPC.`);
if (good < all.length) process.exitCode = 1;
