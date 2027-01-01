// Checks that every Blend contract in our test records runs Blend's own published code, byte for byte.
//   node scripts/blend-hashes.ts      reads each contract's wasm hash from the test network's RPC and prints a table. Exits 1 on a mismatch
// Blend's hashes are copied from blend-utils testnet.contracts.json (BLEND.source below). Our copies of the code (vendor/blend-v2, deployments/wasm)
// are hashed too. A contract the network no longer has (archived or gone) is listed as "not found" and is not a mismatch.
// testnet-switch-blnt.json is left out: that pool runs BLNT's v3 code, not Blend v2. Entries under "copies" are mainnet addresses.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

export const BLEND = {
  source:
    "https://github.com/blend-capital/blend-utils/blob/3e719416a3c8c3ada8cc1e82ac088953c087205d/testnet.contracts.json",
  hashes: {
    pool: "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e", // lendingPoolV2
    pool_factory: "31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9", // poolFactoryV2
    backstop: "c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2", // backstopV2
    emitter: "438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89",
    comet: "8abc28913035c07411ed5d134e6bfeab4723d97ddd4d1a22a0605d35c94d1a36",
  },
  /** Blend's own contracts on the test network, from the same file. */
  ids: {
    pool_factory: "CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6",
    backstop: "CBDVWXT433PRVTUNM56C3JREF3HIZHRBA64NB2C3B2UNCKIS65ZYCLZA",
    emitter: "CC3WJVJINN4E3LPMNTWKK7LQZLYDQMZHZA7EZGXATPHHBPKNZRIO3KZ6",
    comet: "CA5UTUUPHYL5K22UBRUVC37EARZUGYOSGK3IKIXG2JLCC5ZZLI4BDWDM",
    pool: "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF",
  },
} as const;
export type Kind = keyof typeof BLEND.hashes;
export const FILES: Record<Kind, string> = {
  pool: "vendor/blend-v2/pool.wasm",
  pool_factory: "vendor/blend-v2/pool_factory.wasm",
  backstop: "vendor/blend-v2/backstop.wasm",
  emitter: "deployments/wasm/emitter.wasm",
  comet: "deployments/wasm/comet.wasm",
};
export const SKIP_FILES = ["testnet-switch-blnt.json"];
const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const ID = /^C[A-Z2-7]{55}$/;

/** What kind of Blend contract a record's key names, or null. "pool" alone or with a prefix/suffix (open_pool, pool_2); never a lock or door. */
export function kindOf(key: string): Kind | null {
  if (/factory/i.test(key)) return "pool_factory";
  if (/^(backstop|insurance_fund)$/i.test(key)) return "backstop";
  if (/^emitter$/i.test(key)) return "emitter";
  if (/^comet$/i.test(key)) return "comet";
  if (/(^|_)pool(_\d+)?$/i.test(key) && !/lock|door/i.test(key)) return "pool";
  return null;
}
const kindOfHash = (h: unknown) =>
  (Object.entries(BLEND.hashes).find(([, v]) => v === h)?.[0] as Kind | undefined) ?? null;

export interface Row {
  file: string;
  path: string;
  id: string;
  kind: Kind;
}
/** Every Blend contract in one record: an {id, wasm_sha256} entry with a Blend hash or a Blend key name, or a plain C… string under a Blend key name. */
export function collect(file: string, record: unknown): Row[] {
  const rows: Row[] = [];
  const walk = (o: unknown, path: string[]) => {
    if (!o || typeof o !== "object") return;
    if (path.includes("copies")) return;
    const e = o as { id?: unknown; wasm_sha256?: unknown };
    if (typeof e.id === "string" && ID.test(e.id)) {
      const kind = kindOfHash(e.wasm_sha256) ?? kindOf(path.at(-1) ?? "");
      if (kind) rows.push({ file, path: path.join("."), id: e.id, kind });
      return;
    }
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === "string" && ID.test(v)) {
        const kind = kindOf(k);
        if (kind) rows.push({ file, path: [...path, k].join("."), id: v, kind });
      } else walk(v, [...path, k]);
    }
  };
  walk(record, []);
  return rows;
}

export type Verdict = "same" | "MISMATCH" | "not found";
export const verdict = (kind: Kind, onChain: string | null): Verdict =>
  onChain === null ? "not found" : onChain === BLEND.hashes[kind] ? "same" : "MISMATCH";

async function main() {
  const { Chain } = await import("../packages/sdk/src/index.ts");
  const ROOT = resolve(import.meta.dirname, ".."),
    DEP = join(ROOT, "deployments");
  const chain = new Chain();
  await chain.assertTestnet();
  let bad = 0;
  console.log(`Blend's published hashes: ${BLEND.source}\n\nOur copies of Blend's code`);
  for (const [kind, file] of Object.entries(FILES) as [Kind, string][]) {
    const h = sha256(readFileSync(join(ROOT, file))),
      ok = h === BLEND.hashes[kind];
    bad += ok ? 0 : 1;
    console.log(`  ${(ok ? "same" : "MISMATCH").padEnd(10)} ${kind.padEnd(13)} ${h.slice(0, 8)}…  ${file}`);
  }
  const rows: Row[] = Object.entries(BLEND.ids).map(([kind, id]) => ({
    file: "Blend's own",
    path: kind,
    id,
    kind: kind as Kind,
  }));
  for (const f of readdirSync(DEP)
    .filter((f) => f.endsWith(".json") && !SKIP_FILES.includes(f))
    .sort())
    rows.push(...collect(f, JSON.parse(readFileSync(join(DEP, f), "utf8"))));
  const seen = new Map<string, string | null>();
  for (const r of rows) if (!seen.has(r.id)) seen.set(r.id, await chain.wasmHash(r.id));
  const counts: Record<Verdict, number> = { same: 0, MISMATCH: 0, "not found": 0 };
  console.log("\nOn the test network (sha256 of the code each contract runs)");
  for (const r of rows) {
    const h = seen.get(r.id)!,
      v = verdict(r.kind, h);
    counts[v]++;
    console.log(
      `  ${v.padEnd(10)} ${r.kind.padEnd(13)} ${(h ?? "-").slice(0, 8).padEnd(9)} ${r.id}  ${r.file} ${r.path}`,
    );
  }
  bad += counts.MISMATCH;
  console.log(
    `\n${rows.length} rows, ${seen.size} contracts: ${counts.same} same as Blend's published code, ${counts.MISMATCH} mismatch, ${counts["not found"]} not found`,
  );
  if (bad) process.exit(1);
}
if (import.meta.filename === resolve(process.argv[1] ?? "")) await main();
