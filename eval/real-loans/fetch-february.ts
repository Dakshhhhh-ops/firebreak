// What YieldBlox's lenders had in the pool just before each of the three loans of 22 February 2026, from the public copy of
// Stellar's ledgers (AWS Open Data). Read once into february.json:  node eval/real-loans/fetch-february.ts
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { zstdDecompressSync } from "node:zlib";

const { scValToNative, xdr } = createRequire(new URL("../../packages/web/", import.meta.url))("@stellar/stellar-sdk");
const POOL = "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS";
const TOKENS: Record<string, string> = { XLM: "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA", USDC: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75" };
const reversed = (n: number) => (0xffffffff - n).toString(16).toUpperCase().padStart(8, "0");

const out: Record<string, unknown> = {};
for (const loan of JSON.parse(readFileSync(new URL("../../fixtures/yieldblox-2026-02/requests.json", import.meta.url), "utf8"))) {
  if (loan.kind !== "borrow" || loan.ledger < 61_340_000) continue;
  const from = loan.ledger - (loan.ledger % 64_000);
  const url = `https://aws-public-blockchain.s3.us-east-2.amazonaws.com/v1.1/stellar/ledgers/pubnet/${reversed(from)}--${from}-${from + 63_999}/${reversed(loan.ledger)}--${loan.ledger}.xdr.zst`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  // A batch of one ledger: its first and last number and a count, 4 bytes each, then the ledger.
  const ledger = xdr.LedgerCloseMeta.fromXDR(zstdDecompressSync(Buffer.from(await res.arrayBuffer())).subarray(12)).v2;
  const changes = ledger.txProcessing.filter((t: any) => Buffer.from(t.result.transactionHash.value ?? t.result.transactionHash).toString("hex") === loan.tx).flatMap((t: any) => t.txApplyProcessing.v4.operations).flatMap((o: any) => o.changes);
  const entry = (kind: "state" | "updated"): Record<string, bigint> => changes.map((c: any) => c[kind]?.data?.contractData).filter((d: any) => d && scValToNative(xdr.ScVal.scvAddress(d.contract)) === POOL && String(scValToNative(d.key)) === `ResData,${TOKENS[loan.asset]}`).map((d: any) => scValToNative(d.val))[0];
  const before = entry("state"), after = entry("updated"), lent = ((after.d_supply - before.d_supply) * after.d_rate) / 10n ** 12n;
  if (lent - BigInt(loan.amount) > 2n || BigInt(loan.amount) - lent > 2n) throw new Error(`${loan.tx}: the ledger says ${lent}, the fixture ${loan.amount}`);
  out[loan.tx] = { ledger: loan.ledger, asset: loan.asset, supply: Number((before.b_supply * before.b_rate) / 10n ** 12n), borrowed_before: Number((before.d_supply * before.d_rate) / 10n ** 12n), source: url };
}
writeFileSync(new URL("february.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");
console.log(out);
