// The real loans of the 30 days before three attacks, for quiet.ts: Inverse in April 2022, Moonwell and Tectonic. These lenders run copies of Compound's code, the rule closed there at least once, and a free node lists the loans.
//   node eval/attacks-elsewhere/fetch-quiet-loans.ts [case ...]
// Needs a network and about an hour. It saves quiet-loans.json; quiet.ts reads that file.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { all, type Call, hex, reader } from "./fetch-quiet.ts";

/** `logs` lists the loans, `node` answers questions about old blocks. `market` is where people deposit and borrow the asset whose price was wrong later. */
const LENDERS: Record<string, { logs: string; reach: number; batch: number; node: string; ask: number; lender: string; market: string }> = {
  "inverse-2022-04": { logs: "https://rpc.mevblocker.io", reach: 10_000, batch: 1, node: "https://eth-mainnet.public.blastapi.io", ask: 20, lender: "0x4dCf7407AE5C07f8681e1659f626E114A7667339", market: "0x1637e4e9941d55703a7a5e7807d6ada3f7dcd61b" },
  "moonwell-2026-08": { logs: "https://8453.rpc.thirdweb.com", reach: 1000, batch: 1, node: "https://base-mainnet.public.blastapi.io", ask: 20, lender: "0xfBb21d0380beE3312B33c4353c8936a0F13EF26C", market: "0x2f90bb22eb3979f5ffad31ea6c3f0792ca66da32" },
  "tectonic-2026-08": { logs: "https://evm.cronos.org", reach: 2000, batch: 10, node: "https://evm.cronos.org", ask: 10, lender: "0xb3831584acb95ED9cCb0C11f677B5AD01DeaeEc0", market: "0xfe6934fdf050854749945921faa83191bccf20ad" },
};
const BORROW = "0x13ed6866d4e1ee6da46f845c46d7e54120883d75c5ea9a2dacc1c4ca8984ab80"; // Borrow(address,uint256,uint256,uint256)
const words = (h: string) => h.slice(2).match(/.{64}/g) ?? [], out = new URL("quiet-loans.json", import.meta.url), wanted = process.argv.slice(2);

for (const id of wanted.length ? wanted : Object.keys(LENDERS)) {
  const l = LENDERS[id], ask = reader([l.node]), list = reader([l.logs]), q = JSON.parse(gunzipSync(readFileSync(new URL(`quiet/${id}.json.gz`, import.meta.url))).toString());
  const [answer] = await ask([{ method: "eth_call", params: [{ to: l.lender, data: "0xb0772d0b" }, hex(q.last_block)] }]), markets = words(answer).slice(2).map((w) => "0x" + w.slice(24));
  const loans: any[] = [], calls: Call[] = [];
  for (let b = q.first_block; b <= q.last_block; b += l.reach) calls.push({ method: "eth_getLogs", params: [{ fromBlock: hex(b), toBlock: hex(Math.min(b + l.reach - 1, q.last_block)), address: markets, topics: [BORROW] }] });
  for (let i = 0; i < calls.length; i += l.batch) {
    loans.push(...(await list(calls.slice(i, i + l.batch))).flat());
    if (i % 50 === 0) console.error(`${id}: ${i} of ${calls.length}, ${loans.length} loans`);
    await new Promise((ok) => setTimeout(ok, 700));
  }
  // The rule judges what a borrower holds as a deposit there, owes, or borrows. A deposit counts even if it isn't used as security, so this can only be too many.
  const held = await all(ask, loans.map((x) => ({ method: "eth_call", params: [{ to: l.market, data: "0xc37f68e2" + words(x.data)[0] }, x.blockNumber] })), id, l.ask);
  const asked = loans.filter((x, i) => { const [, deposit = "0", debt = "0"] = words(held[i] ?? "0x"); return BigInt("0x" + deposit) || BigInt("0x" + debt) || x.address.toLowerCase() === l.market; });
  const times = await all(ask, asked.map((x) => ({ method: "eth_getBlockByNumber", params: [x.blockNumber, false] })), id, l.ask);
  const saved = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : {};
  saved[id] = { nodes: [l.logs, l.node], read_at: new Date().toISOString(), market: l.market, first_block: q.first_block, last_block: q.last_block, all_loans: loans.length, loans: asked.map((x, i) => ({ tx: x.transactionHash, ts: Number(times[i].timestamp) })) };
  writeFileSync(out, JSON.stringify(saved, null, 1) + "\n");
  console.log(`${id}: ${loans.length} loans, ${asked.length} by somebody with the asset`);
}
