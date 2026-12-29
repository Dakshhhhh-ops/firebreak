// Gets the deployed contract files from Stellar's test network and checks each one's SHA-256 here, before anything runs.
import { type ContractName, CONTRACTS } from "./settings.ts";
import { hex } from "../lib/helpers.ts";

export const RPC = "https://soroban-testnet.stellar.org";
/** `copy`: the network didn't answer, so this is our copy of the file. Its hash has to be the same. */
export interface Got {
  bytes: Uint8Array<ArrayBuffer>;
  sha256: string;
  from: "network" | "copy";
}
const NAMES = Object.keys(CONTRACTS) as ContractName[];
const sha = async (b: Uint8Array<ArrayBuffer>) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", b)));

/** The key of a contract file in the ledger: "contract code" (7) and its hash. */
const keyOf = (hash: string) =>
  btoa(String.fromCharCode(0, 0, 0, 7, ...hash.match(/../g)!.map((b) => parseInt(b, 16))));
/** The file inside a ledger entry. It comes last, after its length, and begins with the four bytes of every WebAssembly file. */
export function fileIn(entry: Uint8Array): Uint8Array<ArrayBuffer> | null {
  for (let i = 4; i + 8 <= entry.length; i++) {
    if (entry[i] || entry[i + 1] !== 0x61 || entry[i + 2] !== 0x73 || entry[i + 3] !== 0x6d) continue;
    const size = new DataView(entry.buffer, entry.byteOffset).getUint32(i - 4);
    if (size && i + size <= entry.length) return new Uint8Array(entry.subarray(i, i + size));
  }
  return null;
}

async function fromNetwork(get: typeof fetch): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "getLedgerEntries",
    params: { keys: NAMES.map((n) => keyOf(CONTRACTS[n].sha256)) },
  });
  const r = await get(RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(12_000),
  });
  const { result } = (await r.json()) as { result?: { entries?: { xdr: string }[] } },
    found = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const e of result?.entries ?? []) {
    const file = fileIn(Uint8Array.from(atob(e.xdr), (c) => c.charCodeAt(0)));
    if (file) found.set(await sha(file), file);
  }
  return found;
}

/** All three files. Throws if one can't be had, or if its hash isn't the one of the deployed contract. */
export async function getCodes(get: typeof fetch = fetch): Promise<Record<ContractName, Got>> {
  const found = await fromNetwork(get).catch(() => new Map<string, Uint8Array<ArrayBuffer>>());
  const all = await Promise.all(
    NAMES.map(async (n): Promise<[ContractName, Got]> => {
      const want = CONTRACTS[n].sha256,
        bytes = found.get(want);
      if (bytes) return [n, { bytes, sha256: want, from: "network" }];
      const r = await get(`/contracts/${n}.wasm`);
      if (!r.ok) throw new Error(`${CONTRACTS[n].name}: neither the network nor this site answered.`);
      const copy = new Uint8Array(await r.arrayBuffer()),
        sha256 = await sha(copy);
      if (sha256 !== want)
        throw new Error(
          `${CONTRACTS[n].name}: this file has another hash than the deployed contract, so it is not run.`,
        );
      return [n, { bytes: copy, sha256, from: "copy" }];
    }),
  );
  return Object.fromEntries(all) as Record<ContractName, Got>;
}
