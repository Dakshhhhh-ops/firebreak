// How long the test network keeps each demo contract: its instance, its code and its stored data. Reads only, no key.
//   node scripts/ttl.ts           lists every entry with its last ledger and the date that is, and flags any ending before 15 Jan 2027
//   node scripts/ttl.ts --extend  also pays testnet rent with extendFootprintTtl, from a new friendbot account made now and never kept,
//                                 and writes the transactions to deployments/testnet-ttl.json (run by .github/workflows/evidence-ttl.yml)
// The demo contracts are those in the deployments/*.json files the site or the README use, or that they name.
// The stored data of a contract is listed by the public index api.stellar.expert; the ledger itself says how long each entry lives.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  Address,
  Chain,
  Keypair,
  Operation,
  PASSPHRASE,
  SorobanDataBuilder,
  TESTNET_BID,
  TransactionBuilder,
  rpc,
  xdr,
} from "../packages/sdk/src/index.ts";
import { fetchRetry } from "../packages/census/src/transport.ts";
import { DEPLOYMENTS, EVIDENCE, ROOT, fund } from "./lib.ts";
import { saveEvidence } from "./evidence.ts";

const DEADLINE = Date.parse("2027-01-15T00:00:00+05:30");
const SECONDS_PER_LEDGER = 5; // an estimate: the test network closes a ledger about every 5 s, sometimes slower
const EXTEND_TO = 1_500_000; // ledgers from now, about 87 days at 5 s a ledger
const OUT = join(DEPLOYMENTS, "testnet-ttl.json");
const INDEX = "https://api.stellar.expert/explorer/testnet/contract-data";

/** Every contract id in the files the site or README use, plus ids they name that some deployments file holds, with a name for each. */
export function demoContracts(): Map<string, string> {
  const files = readdirSync(DEPLOYMENTS).filter((f) => /^testnet.*\.json$/.test(f));
  const named = new Map<string, string>(),
    inFiles = new Map<string, Set<string>>();
  // A contract's own record ({ id: ... } under its role) names it before any mention of it, e.g. a transaction's "on".
  const walk = (v: unknown, file: string, key: string) => {
    if (typeof v === "string" && /^C[A-Z2-7]{55}$/.test(v)) {
      if (!named.has(v)) named.set(v, `${file.replace(/\.json$/, "")} ${key}`);
      inFiles.set(v, (inFiles.get(v) ?? new Set()).add(file.replace(/\.json$/, "")));
    } else if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v)) walk(x, file, /^\d+$/.test(k) ? key : k);
  };
  // pass 1: only `id` fields, named by their parent key; pass 2: every other mention
  const walkIds = (v: unknown, file: string, parent: string) => {
    if (!v || typeof v !== "object") return;
    const id = (v as { id?: unknown }).id;
    if (typeof id === "string" && /^C[A-Z2-7]{55}$/.test(id) && !named.has(id))
      named.set(id, `${file.replace(/\.json$/, "")} ${parent}`);
    for (const [k, x] of Object.entries(v)) walkIds(x, file, k);
  };
  const all = files.map((f) => [f, JSON.parse(readFileSync(join(DEPLOYMENTS, f), "utf8"))] as const);
  for (const [f, j] of all) walkIds(j, f, f);
  for (const [f, j] of all) walk(j, f, f);
  const sources = [join(ROOT, "README.md"), ...srcFiles(join(ROOT, "packages/web/src"))]
    .map((p) => readFileSync(p, "utf8"))
    .join("\n");
  const usedFiles = new Set([...sources.matchAll(/deployments\/(testnet[\w.-]*)\.json/g)].map((m) => m[1]));
  const usedIds = new Set(sources.match(/C[A-Z2-7]{55}/g) ?? []);
  return new Map([...named].filter(([id]) => usedIds.has(id) || [...inFiles.get(id)!].some((f) => usedFiles.has(f))));
}
const srcFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory()
      ? d.name === "generated"
        ? []
        : srcFiles(join(dir, d.name))
      : /\.(ts|tsx)$/.test(d.name)
        ? [join(dir, d.name)]
        : [],
  );

interface Entry {
  contract: string;
  name: string;
  kind: "instance" | "code" | "data";
  key: xdr.LedgerKey;
  liveUntil: number;
  bytes: number;
}

const instanceKey = (id: string) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(id).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
const dataKey = (id: string, key: xdr.ScVal) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(id).toScAddress(),
      key,
      durability: xdr.ContractDataDurability.persistent,
    }),
  );

async function read(chain: Chain, keys: xdr.LedgerKey[]) {
  const out: rpc.Api.LedgerEntryResult[] = [];
  for (let i = 0; i < keys.length; i += 100)
    out.push(...(await chain.server.getLedgerEntries(...keys.slice(i, i + 100))).entries);
  return out;
}

/** Persistent keys the index lists for a contract. shortcut: at most 500 per contract, enough for these demos; page further if one ever holds more. */
async function storedKeys(id: string): Promise<xdr.ScVal[]> {
  const keys: xdr.ScVal[] = [];
  for (let url: string | null = `${INDEX}/${id}?limit=100`, page = 0; url && page < 5; page++) {
    const res = await fetchRetry(url); // waits and tries again when the index answers 429
    if (!res.ok) throw new Error(`api.stellar.expert ${res.status} for ${id}`);
    const j = (await res.json()) as {
      _embedded: { records: { key: string; durability: string }[] };
      _links: { next?: { href: string } };
    };
    const recs = j._embedded.records;
    keys.push(...recs.filter((r) => r.durability === "persistent").map((r) => xdr.ScVal.fromXDR(r.key, "base64")));
    url = recs.length === 100 && j._links.next ? `https://api.stellar.expert${j._links.next.href}` : null;
  }
  return keys;
}

export async function entries(chain: Chain): Promise<Entry[]> {
  const contracts = demoContracts();
  const ids = [...contracts.keys()];
  const insts = await read(chain, ids.map(instanceKey));
  const out: Entry[] = [];
  const codes = new Map<string, string>();
  const tokens: string[] = [];
  for (const e of insts) {
    const id = Address.fromScAddress((e.key as any).contractData.contract).toString();
    out.push({
      contract: id,
      name: contracts.get(id)!,
      kind: "instance",
      key: e.key,
      liveUntil: e.liveUntilLedgerSeq!,
      bytes: e.val.toXDR().length,
    });
    const exe = (e.val as any).contractData.val.instance.executable;
    if (exe.type === "contractExecutableWasm") codes.set(Buffer.from(exe.wasmHash.value).toString("hex"), id);
    else tokens.push(id);
  }
  const missing = ids.filter((id) => !out.some((e) => e.contract === id));
  if (missing.length)
    console.log(
      `Not on the test network now (archived, or an id of the main network): ${missing.map((id) => `${contracts.get(id)} ${id}`).join(", ")}`,
    );
  for (const e of await read(
    chain,
    [...codes.keys()].map((h) =>
      xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(h, "hex") })),
    ),
  )) {
    const id = codes.get(Buffer.from((e.key as any).contractCode.hash.value).toString("hex"))!;
    out.push({
      contract: id,
      name: contracts.get(id)!,
      kind: "code",
      key: e.key,
      liveUntil: e.liveUntilLedgerSeq!,
      bytes: e.val.toXDR().length,
    });
  }
  // A token contract holds every holder's balance; only the balances of demo contracts are ours to keep.
  const keys: [string, xdr.LedgerKey][] = [];
  for (const id of ids) {
    if (tokens.includes(id))
      for (const holder of ids)
        keys.push([id, dataKey(id, xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Balance"), new Address(holder).toScVal()]))]);
    else if (out.some((e) => e.contract === id)) for (const k of await storedKeys(id)) keys.push([id, dataKey(id, k)]);
  }
  const byKey = new Map(keys.map(([id, k]) => [k.toXDR("base64"), id]));
  for (const e of await read(chain, [...new Map(keys.map(([, k]) => [k.toXDR("base64"), k])).values()])) {
    // the node takes no key twice
    const id = byKey.get(e.key.toXDR("base64"))!;
    out.push({
      contract: id,
      name: contracts.get(id)!,
      kind: "data",
      key: e.key,
      liveUntil: e.liveUntilLedgerSeq!,
      bytes: e.val.toXDR().length,
    });
  }
  return out;
}

const dateOf = (ledger: number, now: { sequence: number; closeTime: number }) =>
  (now.closeTime + (ledger - now.sequence) * SECONDS_PER_LEDGER) * 1000;
const ist = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
async function latest(chain: Chain) {
  const l = await chain.server.getLatestLedger();
  return { sequence: l.sequence, closeTime: Number((l as { closeTime?: string }).closeTime) };
}

function report(list: Entry[], now: { sequence: number; closeTime: number }) {
  const sorted = [...list].sort((a, b) => a.liveUntil - b.liveUntil);
  for (const e of sorted) {
    const at = dateOf(e.liveUntil, now);
    console.log(
      `${at < DEADLINE ? "BEFORE 15 JAN " : ""}${e.name} ${e.contract} ${e.kind}: ledger ${e.liveUntil}, about ${ist(at)} IST`,
    );
  }
  const first = sorted[0];
  const soon = sorted.filter((e) => dateOf(e.liveUntil, now) < DEADLINE).length;
  console.log(
    `\n${list.length} entries of ${new Set(list.map((e) => e.contract)).size} contracts, at ledger ${now.sequence}. Dates are estimates, at about ${SECONDS_PER_LEDGER} s a ledger.`,
  );
  if (first)
    console.log(
      `Earliest: ${first.name} ${first.kind}, about ${ist(dateOf(first.liveUntil, now))} IST. ${soon} end before 15 Jan 2027.`,
    );
  return { first, soon };
}

/** Groups entries into transactions under the network's read limits per transaction. */
export function batches<T extends { bytes: number }>(list: T[], maxCount = 25, maxBytes = 90_000): T[][] {
  const out: T[][] = [];
  for (const e of list) {
    const last = out.at(-1);
    if (last && last.length < maxCount && last.reduce((s, x) => s + x.bytes, 0) + e.bytes <= maxBytes) last.push(e);
    else out.push([e]);
  }
  return out;
}

async function extend(
  chain: Chain,
  list: Entry[],
  now: { sequence: number; closeTime: number },
  saved: (txs: { hash: string; ledger: number; entries: number }[], payers: string[]) => void,
) {
  await chain.assertTestnet();
  // testnet only, made for this run and never written down; a fresh one when friendbot's 10,000 test XLM run out
  const payers: Keypair[] = [];
  const newPayer = async () => {
    payers.push(Keypair.random());
    await fund(chain, payers.at(-1)!.publicKey());
  };
  await newPayer();
  const due = list
    .filter((e) => e.liveUntil < now.sequence + EXTEND_TO - 10_000)
    .sort((a, b) => a.liveUntil - b.liveUntil); // soonest first
  const txs: { hash: string; ledger: number; entries: number }[] = [];
  for (const group of batches(due)) {
    const send = () =>
      chain.deliver(async () => {
        const payer = payers.at(-1)!;
        const account = await chain.server.getAccount(payer.publicKey());
        const tx = new TransactionBuilder(account, { fee: String(TESTNET_BID), networkPassphrase: PASSPHRASE })
          .addOperation(Operation.extendFootprintTtl({ extendTo: EXTEND_TO }))
          .setSorobanData(new SorobanDataBuilder().setReadOnly(group.map((e) => e.key)).build())
          .setTimeout(300)
          .build();
        const ready = rpc.assembleTransaction(tx, await chain.simulate(tx, "extendFootprintTtl")).build();
        ready.sign(payer);
        return ready;
      }, "extendFootprintTtl");
    const sent = await send().catch(async (e) => {
      if (!/insufficient|underfunded|balance/i.test(String(e))) throw e;
      await newPayer();
      return send();
    });
    txs.push({ hash: sent.hash, ledger: sent.ledger, entries: group.length });
    const { status, createdAt, envelopeXdr, resultXdr, resultMetaXdr, diagnosticEventsXdr = [] } = sent.raw;
    saveEvidence(EVIDENCE, {
      hash: sent.hash,
      status,
      ledger: sent.ledger,
      createdAt,
      envelopeXdr,
      resultXdr,
      resultMetaXdr,
      diagnosticEventsXdr,
    }); // the evidence test wants a copy of every recorded tx
    console.log(`extended ${group.length} entries in ${sent.hash}`);
    saved(
      txs,
      payers.map((p) => p.publicKey()),
    ); // after each one, so a run that is stopped still leaves its record
  }
  return { payers: payers.map((p) => p.publicKey()), txs, extended: due.length };
}

if (import.meta.main) {
  const chain = new Chain();
  const now = await latest(chain);
  const before = await entries(chain);
  const b = report(before, now);
  if (process.argv.includes("--extend")) {
    const row = (e: Entry | undefined, at: typeof now) =>
      e && { name: e.name, kind: e.kind, live_until: e.liveUntil, about: ist(dateOf(e.liveUntil, at)) };
    // Transactions of an earlier run that this file recorded stay in it.
    const earlier = existsSync(OUT)
      ? (JSON.parse(readFileSync(OUT, "utf8")) as { transactions: unknown[] }).transactions
      : [];
    const record: Record<string, unknown> = {
      network: "testnet",
      note: `Rent paid with extendFootprintTtl (extend_to ${EXTEND_TO} ledgers) by node scripts/ttl.ts --extend, from friendbot accounts made for the run. Dates are estimates at about ${SECONDS_PER_LEDGER} s a ledger, in IST.`,
      before: {
        ledger: now.sequence,
        entries: before.length,
        earliest: row(b.first, now),
        ending_before_15_jan: b.soon,
      },
      after: null,
    };
    const save = () => writeFileSync(OUT, `${JSON.stringify(record, null, 2)}\n`);
    const done = await extend(chain, before, now, (txs, payers) => {
      Object.assign(record, { payers, transactions: [...earlier, ...txs] });
      save();
    });
    const later = await latest(chain);
    const after = await entries(chain);
    console.log("\nAfter:");
    const a = report(after, later);
    Object.assign(record, {
      after: {
        ledger: later.sequence,
        entries: after.length,
        earliest: row(a.first, later),
        ending_before_15_jan: a.soon,
      },
      extended: done.extended,
      payers: done.payers,
      transactions: [...earlier, ...done.txs],
    });
    save();
    console.log(`wrote ${OUT}`);
    if (a.soon) process.exitCode = 1;
  }
}
