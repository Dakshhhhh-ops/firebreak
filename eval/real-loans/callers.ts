// Who took the 912 loans, and through what: how many apps would have to change their lines if these pools had the lock.
//   node eval/real-loans/callers.ts               offline: counts callers.csv
//   node eval/real-loans/callers.ts <raw folder>  writes callers.csv from the raw records first (they are not in this repo). Needs `npm ci` in packages/census
// People and contracts are numbered in the order they first appear. Each row has its transaction, so every row can be looked up.
import { createReadStream, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { POOLS, type Request } from "./recompute.ts";

const FILE = new URL("callers.csv", import.meta.url);

async function rebuild(raw: string) {
  const { scValToNative, xdr } = createRequire(new URL("../../packages/census/", import.meta.url))("@stellar/stellar-sdk");
  const val = (b64: string) => scValToNative(xdr.ScVal.fromXDR(b64, "base64")), called = new Map<string, string>();
  for await (const line of createInterface({ input: createReadStream(join(raw, "loan-transactions.jsonl")) })) {
    if (!line) continue;
    const t = JSON.parse(line), env = xdr.TransactionEnvelope.fromXDR(t.envelopeXdr, "base64"), ops = (env.v1 ?? env.feeBump.tx.innerTx.v1).tx.operations;
    if (ops.length !== 1) throw new Error(`${t.txHash}: more than one operation`); // Stellar allows one contract call in a transaction
    called.set(t.txHash, scValToNative(xdr.ScVal.scvAddress(ops[0].body.invokeHostFunctionOp.hostFunction.invokeContract.contractAddress)));
  }
  const number = () => { const seen = new Map<string, number>(); return (x: string) => seen.get(x) ?? (seen.set(x, seen.size + 1), seen.size); };
  const person = number(), contract = number();
  const rows = readFileSync(join(raw, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.contractId in POOLS).sort((a, b) => (a.id < b.id ? -1 : 1)).flatMap((e) => {
    const [kind, , user] = e.topic.map(val);
    if (kind !== "borrow" && kind !== "flash_loan") return [];
    const first = called.get(e.txHash);
    if (!first) throw new Error(`${e.txHash}: not in the records`);
    return [[e.txHash, POOLS[e.contractId].name, kind, person(user), first in POOLS ? "pool" : `contract ${contract(first)}`].join(",")];
  });
  writeFileSync(FILE, ["tx,pool,kind,borrower,called", ...rows].join("\n") + "\n");
}

export interface Count { loans: number; borrowers: number; straight: { loans: number; borrowers: number }; through: { loans: number; borrowers: number; contracts: number } }
export function count(pools: string[], kind?: string): Count {
  const rows = readFileSync(FILE, "utf8").trim().split("\n").slice(1).map((l) => l.split(",")).filter((r) => pools.includes(r[1]) && (!kind || r[2] === kind));
  const people = (x: string[][]) => new Set(x.map((r) => r[3])).size, straight = rows.filter((r) => r[4] === "pool"), through = rows.filter((r) => r[4] !== "pool");
  return {
    loans: rows.length, borrowers: people(rows), straight: { loans: straight.length, borrowers: people(straight) },
    through: { loans: through.length, borrowers: people(through), contracts: new Set(through.map((r) => r[4])).size },
  };
}
/** Loans whose debt was gone when the transaction ended, and the rest. */
export function paidBack(pools: string[]): { at_once: number; stayed_open: number } {
  const loans = (readFileSync(new URL("requests.jsonl", import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l)) as Request[]).filter((r) => pools.includes(r.pool)).flatMap((r) => r.loans);
  const at_once = loans.filter((l) => BigInt(l.debt[1]) <= BigInt(l.debt[0])).length;
  return { at_once, stayed_open: loans.length - at_once };
}

if (import.meta.filename === resolve(process.argv[1] ?? "")) {
  if (process.argv[2]) await rebuild(process.argv[2]);
  const say = (name: string, c: Count) => console.log(`${name}: ${c.loans} loans to ${c.borrowers} accounts. ${c.straight.loans} went straight to the pool (${c.straight.borrowers} accounts), ${c.through.loans} through ${c.through.contracts} other contracts (${c.through.borrowers} accounts).`);
  const open = ["Fixed v2.1", "BLNT Fixed"], back = paidBack(open);
  for (const p of [...open, "YieldBlent"]) say(p, count([p]));
  say("The two pools that lend today", count(open));
  say("  flash loans there", count(open, "flash_loan"));
  say("  other loans there", count(open, "borrow"));
  console.log(`Of those ${back.at_once + back.stayed_open} loans, ${back.at_once} were paid back inside the same transaction and ${back.stayed_open} stayed open.`);
}
