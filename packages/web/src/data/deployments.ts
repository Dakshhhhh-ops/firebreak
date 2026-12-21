// deployments/testnet.json (scripts/deploy-testnet.sh) and proposals/*.json, both owned by chain-tools.
// Their shapes are not fixed yet, so contract IDs are found by key name anywhere in the file.

const deployFiles = import.meta.glob("../../../../deployments/testnet.json", { eager: true, import: "default" });
const proposalFiles = import.meta.glob("../../../../proposals/*.json", { eager: true, import: "default" });

export type Json = unknown;

/** Depth-first search for the first string value whose key matches one of `keys` (case/underscore-insensitive). */
export function findId(obj: Json, keys: string[]): string | null {
  const want = keys.map((k) => k.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const stack: Json[] = [obj];
  while (stack.length) {
    const cur = stack.shift();
    if (typeof cur !== "object" || cur === null) continue;
    for (const [k, v] of Object.entries(cur)) {
      const nk = k.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (want.includes(nk)) {
        if (typeof v === "string") return v;
        if (typeof v === "object" && v !== null) {
          const inner = (v as Record<string, unknown>).id ?? (v as Record<string, unknown>).contract ?? (v as Record<string, unknown>).address;
          if (typeof inner === "string") return inner;
        }
      }
      if (typeof v === "object") stack.push(v);
    }
  }
  return null;
}

export interface Testnet {
  raw: Json;
  guardedPool: string | null;
  openPool: string | null;
  policyOracle: string | null;
  guardian: string | null;
  vault: string | null;
}

export function readTestnet(raw: Json): Testnet {
  return {
    raw,
    guardedPool: findId(raw, ["p_guarded", "pool_guarded", "guarded_pool", "guardedPool", "guarded"]),
    openPool: findId(raw, ["p_open", "pool_open", "open_pool", "openPool"]),
    policyOracle: findId(raw, ["policy_oracle", "policyOracle", "firebreak_policy_oracle"]),
    guardian: findId(raw, ["guardian", "firebreak_guardian"]),
    vault: findId(raw, ["defindex_vault", "vault", "defindexVault"]),
  };
}

export const testnet: Testnet | null = Object.values(deployFiles)[0] !== undefined ? readTestnet(Object.values(deployFiles)[0]) : null;

export const proposals: { file: string; json: Json }[] = Object.entries(proposalFiles).map(([k, json]) => ({
  file: "proposals/" + k.split("/").pop(),
  json,
}));
