// The calls that would put our lock on a real pool, asked of the main network as a question only: simulateTransaction, with the pool's own admin
// (or the account that commands it) as the source. Nothing is signed or sent, no key is read, and this file has no code that could send.
//   node scripts/mainnet-dryrun.ts                      the two pools that lend today, written to eval/mainnet-dryrun/<ledger>/
//   node scripts/mainnet-dryrun.ts --out <dir> --all    every pool in the census that lends or holds deposits, written to <dir> outside the repo
//   node scripts/mainnet-dryrun.ts --out <dir> CBAKAZ…  only these, by address or by the census name
// We publish only the two pools that lend today. Answers for other pools are kept out of the repo, so --out is needed for them.
// scripts/mainnet-dryrun.test.ts fails if this file ever names a way to send.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  Address,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from "../packages/sdk/src/index.ts";
import { ROOT } from "./lib.ts";

const PUBLIC = "Public Global Stellar Network ; September 2015";
const RPCS = ["https://mainnet.sorobanrpc.com", "https://rpc.lightsail.network"];
const HORIZON = "https://horizon.stellar.org";
/** Stands in for the lock's address: no contract lives there. A real install names the lock the pool's admin created. */
export const PLACEHOLDER_LOCK = Address.contract(Buffer.alloc(32)).toString();
/** Any account: simulating needs a source, not one that exists. Used only where the pool's admin is a contract with no account behind it. */
const ANY_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
/** The lock keeps the pool shut this way: Blend refuses every loan whose collateral is worth less than min_collateral (scripts/door-lib.ts). */
const CLOSED = 2n ** 127n - 1n;
export const WASMS = [
  {
    call: "upload lock v3",
    file: "deployments/wasm/firebreak_door_v3.wasm",
    sha256: "5b65c0b38cb6a8053bf00974edab5f1e328bf99f46bbb6b398cb31006fa39142",
  },
  {
    call: "upload first lock",
    file: "deployments/wasm/firebreak_door.wasm",
    sha256: "4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1",
  },
];
/** Two builds of pool-status-admin (vendor/README.md): its only calls set the status and pass on its ownership, so it can never approve another call on the pool. */
const STATUS_ADMINS = [
  "3dcd913e4583eb1bf5cf5dc0de197c5a77d944057cc7b4d7faf0379c2cb1b348",
  "74d5899a70b7184ea9ed6b9f2de5d7483cb141c7c78977cdd3956594dd2570d1",
];
const FIT = "packages/census/demand/demand-2026-12-28.fit.json";

export interface Row {
  pool: string;
  id: string;
  call: string;
  accepted: "yes" | "no" | "only if the admin contract approves";
  error?: string;
  fee_stroops?: number;
  fee_xlm?: string;
  signatures: string;
  ledger: number;
  proof: string;
}

let ledger = 0,
  dir = "";
const save: Record<string, unknown> = {};

async function rpc(method: string, params: object): Promise<any> {
  let last: unknown;
  for (const url of [RPCS[0], RPCS[0], RPCS[1]]) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const body = await res.json();
      if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
      if (body.result?.latestLedger) ledger = Math.max(ledger, Number(body.result.latestLedger));
      return { url, request: { jsonrpc: "2.0", id: 1, method, params }, response: body };
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw last;
}

/** A source account for the builder: the real sequence when Horizon knows the account. */
const source = (id: string, seq = "0") => ({
  accountId: () => id,
  sequenceNumber: () => seq,
  incrementSequenceNumber() {},
});
const build = (from: { id: string; seq: string }, op: xdr.Operation) =>
  new TransactionBuilder(source(from.id, from.seq) as never, { fee: "100", networkPassphrase: PUBLIC })
    .addOperation(op)
    .setTimeout(0)
    .build();
const firstLine = (s: string) => s.split("\n")[0].slice(0, 160);
const retval = (r: any) => scValToNative(xdr.ScVal.fromXDR(r.response.result.results[0].xdr, "base64"));
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

async function view(
  contract: string,
  fn: string,
  args: xdr.ScVal[] = [],
): Promise<{ ok: boolean; value?: any; raw: any }> {
  const raw = await rpc("simulateTransaction", {
    transaction: build(
      { id: ANY_ACCOUNT, seq: "0" },
      Operation.invokeContractFunction({ contract, function: fn, args }),
    ).toXDR(),
  });
  return raw.response.result?.error || !raw.response.result?.results?.length
    ? { ok: false, raw }
    : { ok: true, value: retval(raw), raw };
}

async function instance(id: string) {
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(id).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const raw = await rpc("getLedgerEntries", { keys: [key.toXDR("base64")] });
  const entry = raw.response.result.entries?.[0];
  if (!entry) return { raw, storage: {} as Record<string, unknown>, wasm: null as string | null };
  const inst = (xdr.LedgerEntryData.fromXDR(entry.xdr, "base64") as any).contractData.val.instance;
  const storage = Object.fromEntries(
    (inst.storage ?? []).map((e: any) => [JSON.stringify(scValToNative(e.key)), scValToNative(e.val)]),
  );
  return {
    raw,
    storage,
    wasm:
      inst.executable?.type === "contractExecutableWasm"
        ? Buffer.from(inst.executable.wasmHash.value).toString("hex")
        : null,
  };
}

/** Counts and the medium threshold only: Soroban checks an account's signatures against it. The keys themselves are not kept. */
async function account(
  id: string,
): Promise<{ exists: boolean; seq: string; keys: number; needed: number | null; med: number }> {
  const res = await fetch(`${HORIZON}/accounts/${id}`);
  if (res.status === 404) return { exists: false, seq: "0", keys: 0, needed: null, med: 0 };
  const a = await res.json();
  const weights = (a.signers as { weight: number }[])
    .map((s) => s.weight)
    .filter((w) => w > 0)
    .sort((x, y) => y - x);
  const med = a.thresholds.med_threshold as number;
  let needed: number | null = null;
  for (let n = 1, sum = 0; n <= weights.length; n++)
    if ((sum += weights[n - 1]) >= Math.max(med, 1)) {
      needed = n;
      break;
    }
  return { exists: true, seq: a.sequence, keys: weights.length, needed, med };
}
export const keysText = (keys: number, needed: number | null, med: number) =>
  needed === null
    ? keys
      ? `nobody: ${keys} keys never reach the threshold of ${med}`
      : "nobody: no key can sign"
    : `${needed} of ${keys} ${keys === 1 ? "key" : "keys"}`;

/** Asks twice: once recording what must sign, then once more with those signers and mainnet checking them. Both answers are saved. */
async function ask(
  name: string,
  from: { id: string; seq: string },
  op: (auth?: xdr.SorobanAuthorizationEntry[]) => xdr.Operation,
  adminIsContract: boolean | "status only",
  signatures: string,
  pool: { name: string; id: string },
) {
  const tx = build(from, op());
  const record = await rpc("simulateTransaction", { transaction: tx.toXDR() });
  const r = record.response.result;
  const file = `${slug(pool.name)}.${slug(name)}.json`;
  const out: Record<string, unknown> = {
    what: `${name} on ${pool.name}, simulated as ${from.id}. Nothing signed or sent. The transaction XDR in each request is unsigned and can be pasted into Stellar Lab.`,
    record,
  };
  let row: Row;
  const fee = (res: any) => Number(res.minResourceFee) + 100;
  if (r.error)
    row = {
      pool: pool.name,
      id: pool.id,
      call: name,
      accepted: "no",
      error: firstLine(r.error),
      signatures,
      ledger,
      proof: file,
    };
  else if (!r.results?.[0]?.auth?.length)
    row = {
      pool: pool.name,
      id: pool.id,
      call: name,
      accepted: "yes",
      fee_stroops: fee(r),
      signatures,
      ledger,
      proof: file,
    };
  else {
    // Mainnet checks the signers now. For an account that is the source, it trusts the envelope's signature, which is why its keys are counted above.
    const auth = r.results[0].auth.map((a: string) => xdr.SorobanAuthorizationEntry.fromXDR(a, "base64"));
    const enforce = await rpc("simulateTransaction", {
      transaction: build(from, op(auth)).toXDR(),
      authMode: "enforce",
    });
    out.enforce = enforce;
    const e = enforce.response.result;
    row = e.error
      ? adminIsContract === "status only"
        ? {
            pool: pool.name,
            id: pool.id,
            call: name,
            accepted: "no",
            error: `${firstLine(e.error)}: the admin contract can only set the status`,
            signatures,
            ledger,
            proof: file,
          }
        : adminIsContract
          ? {
              pool: pool.name,
              id: pool.id,
              call: name,
              accepted: "only if the admin contract approves",
              error: firstLine(e.error),
              fee_stroops: fee(r),
              signatures,
              ledger,
              proof: file,
            }
          : {
              pool: pool.name,
              id: pool.id,
              call: name,
              accepted: "no",
              error: firstLine(e.error),
              signatures,
              ledger,
              proof: file,
            }
      : {
          pool: pool.name,
          id: pool.id,
          call: name,
          accepted: "yes",
          fee_stroops: fee(e),
          signatures,
          ledger,
          proof: file,
        };
  }
  // Simulation doesn't check the envelope's signatures, so an account that nobody can sign for would pass. It can't.
  if (row.accepted === "yes" && signatures.includes("nobody"))
    Object.assign(row, { accepted: "no", error: "valid, but nobody can sign for the admin" });
  if (row.fee_stroops) row.fee_xlm = (row.fee_stroops / 1e7).toFixed(row.fee_stroops < 100_000 ? 5 : 2);
  save[file] = out;
  return row;
}

export function pools(args: string[], all = false) {
  const fit = JSON.parse(readFileSync(join(ROOT, FIT), "utf8")) as {
    pools: { name: string; id: string; lends: boolean; supplied_usd: number }[];
  };
  // Lends today, or holds deposits. The amounts themselves are not used further.
  const known = fit.pools.filter((p) => p.lends || p.supplied_usd > 0);
  if (!args.length) return known.filter((p) => all || p.lends).map(({ name, id }) => ({ name, id }));
  return args
    .map(
      (a) =>
        known.find((p) => p.id === a || p.name.toLowerCase() === a.toLowerCase()) ??
        (/^C[A-Z2-7]{55}$/.test(a) ? { name: a.slice(0, 8), id: a } : null),
    )
    .map((p, i) => {
      if (!p) throw new Error(`${args[i]} is no pool address and no name in ${FIT}`);
      return { name: p.name, id: p.id };
    });
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: "string" }, all: { type: "boolean" } },
  });
  const list = pools(positionals, values.all);
  const lending = pools([]).map((p) => p.id);
  const outside = values.out && resolve(values.out);
  if (list.some((p) => !lending.includes(p.id)) && (!outside || !relative(ROOT, outside).startsWith("..")))
    throw new Error("answers for pools that do not lend today stay out of the repo: give --out <dir> outside it");
  const wasms = WASMS.map((w) => {
    const bytes = readFileSync(join(ROOT, w.file));
    if (createHash("sha256").update(bytes).digest("hex") !== w.sha256)
      throw new Error(`${w.file} is not the file whose sha256 is ${w.sha256}`);
    return { ...w, bytes };
  });
  const rows: Row[] = [];
  const uploaded = new Map<string, Row[]>();
  for (const pool of list) {
    const inst = await instance(pool.id);
    save[`${slug(pool.name)}.instance.json`] = inst.raw;
    const admin = Object.entries(inst.storage).find(([k]) => /admin/i.test(k) && !/status|propos/i.test(k))?.[1] as
      string | undefined;
    const config = await view(pool.id, "get_config");
    save[`${slug(pool.name)}.get-config.json`] = config.raw;
    if (!admin || !config.ok) {
      rows.push({
        pool: pool.name,
        id: pool.id,
        call: "read admin and get_config",
        accepted: "no",
        error: !admin ? "no admin in instance storage" : firstLine(config.raw.response.result.error),
        signatures: "",
        ledger,
        proof: `${slug(pool.name)}.get-config.json`,
      });
      continue;
    }

    // Who signs: the admin itself if it is an account, else the account that owns the admin contract, if it has one.
    let from = { id: ANY_ACCOUNT, seq: "0" },
      signatures: string,
      owner: string | undefined;
    if (admin.startsWith("G")) {
      const a = await account(admin);
      from = { id: admin, seq: a.exists ? a.seq : "0" };
      signatures = a.exists ? keysText(a.keys, a.needed, a.med) : "nobody: the account does not exist";
    } else {
      const got = await view(admin, "get_owner");
      save[`${slug(pool.name)}.admin-owner.json`] = got.raw;
      owner = got.ok && typeof got.value === "string" && got.value.startsWith("G") ? got.value : undefined;
      if (owner) {
        const a = await account(owner);
        from = { id: owner, seq: a.exists ? a.seq : "0" };
        signatures = `admin contract, its owner: ${a.exists ? keysText(a.keys, a.needed, a.med) : "no account"}`;
      } else signatures = "admin contract: its own rules";
    }

    // The upload doesn't depend on the pool: asked once for each account that would pay for it.
    if (!uploaded.has(from.id)) {
      const ups: Row[] = [];
      for (const w of wasms)
        ups.push(
          await ask(
            w.call,
            from,
            () => Operation.uploadContractWasm({ wasm: w.bytes }),
            false,
            "any one account",
            pool,
          ),
        );
      uploaded.set(from.id, ups);
      rows.push(...ups);
    }
    const adminInst = admin.startsWith("G") ? null : await instance(admin);
    if (adminInst) save[`${slug(pool.name)}.admin-instance.json`] = adminInst.raw;
    const adminIsContract = !adminInst
      ? false
      : STATUS_ADMINS.includes(adminInst.wasm ?? "")
        ? ("status only" as const)
        : true;
    rows.push(
      await ask(
        "propose_admin",
        from,
        (auth) =>
          Operation.invokeContractFunction({
            contract: pool.id,
            function: "propose_admin",
            args: [new Address(PLACEHOLDER_LOCK).toScVal()],
            auth,
          }),
        adminIsContract,
        signatures,
        pool,
      ),
    );
    const cfg = config.value as { bstop_rate?: number; max_positions?: number };
    rows.push(
      await ask(
        "update_pool, closed",
        from,
        (auth) =>
          Operation.invokeContractFunction({
            contract: pool.id,
            function: "update_pool",
            args: [
              nativeToScVal(cfg.bstop_rate, { type: "u32" }),
              nativeToScVal(cfg.max_positions, { type: "u32" }),
              nativeToScVal(CLOSED, { type: "i128" }),
            ],
            auth,
          }),
        adminIsContract,
        signatures,
        pool,
      ),
    );
    // When closing is refused: is it the lock's value, or does the pool refuse its own settings too?
    if (rows.at(-1)!.error?.includes("Error(Contract"))
      rows.push(
        await ask(
          "update_pool, unchanged",
          from,
          (auth) =>
            Operation.invokeContractFunction({
              contract: pool.id,
              function: "update_pool",
              args: [
                nativeToScVal(cfg.bstop_rate, { type: "u32" }),
                nativeToScVal(cfg.max_positions, { type: "u32" }),
                nativeToScVal(BigInt((cfg as { min_collateral: bigint }).min_collateral), { type: "i128" }),
              ],
              auth,
            }),
          adminIsContract,
          signatures,
          pool,
        ),
      );
    // A pool whose admin can only set the status takes the lock through the switch, which needs the admin contract's ownership.
    const until = ledger + 17_280; // about a day: the offer of ownership lapses after it
    if (owner)
      rows.push(
        await ask(
          "transfer_ownership",
          from,
          (auth) =>
            Operation.invokeContractFunction({
              contract: admin,
              function: "transfer_ownership",
              args: [new Address(PLACEHOLDER_LOCK).toScVal(), nativeToScVal(until, { type: "u32" })],
              auth,
            }),
          false,
          signatures,
          pool,
        ),
      );
    console.log(
      rows
        .filter((r) => r.id === pool.id)
        .map(
          (r) =>
            `${pool.name.padEnd(20)} ${r.call.padEnd(20)} ${r.accepted.padEnd(4)} ${r.fee_xlm ?? ""} ${r.error ?? ""}`,
        )
        .join("\n"),
    );
  }
  const first = Math.min(...rows.map((r) => r.ledger).filter(Boolean));
  dir = join(outside || join(ROOT, "eval/mainnet-dryrun"), String(first));
  mkdirSync(dir, { recursive: true });
  for (const [f, v] of Object.entries(save)) writeFileSync(join(dir, f), JSON.stringify(v, null, 1));
  const results = {
    what: "Simulated on mainnet, nothing signed or sent. Each call is asked on its own, from the state of that ledger, not one after another.",
    placeholder_lock: PLACEHOLDER_LOCK,
    closed_min_collateral: String(CLOSED),
    from_ledger: first,
    to_ledger: ledger,
    read_at: new Date().toISOString(),
    rpc: RPCS[0],
    rows,
  };
  writeFileSync(join(dir, "results.json"), JSON.stringify(results, null, 1) + "\n");
  console.log(`ledger ${first} to ${ledger}: ${rows.length} calls, saved in ${dir} (${readdirSync(dir).length} files)`);
}

if (import.meta.main) await main();
