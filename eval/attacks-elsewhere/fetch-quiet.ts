// The 30 days before each attack, for quiet.ts: what the protocol's own price source said every five minutes, read again from free public nodes.
//   node eval/attacks-elsewhere/fetch-quiet.ts [case ...]
// Needs a network and up to some hours. quiet.ts and its test don't: they read what is saved in quiet.json.gz.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";

const here = (f: string) => new URL(f, import.meta.url), json = (f: string) => JSON.parse(readFileSync(here(f), "utf8"));
/** The span ends an hour before the first loan, so that no price of the attack itself is in it. 19 more marks fill the rule's first row. */
const STEP = 300, DAYS = 30, MARKS = (DAYS * 86400) / STEP + 19, BATCH = 20, SIDE_BY_SIDE = 3;
/** Free, without a key, and with old blocks when we asked them on 28 December 2026. BATCH stays under what each of them allows. */
const NODES: Record<string, string[]> = {
  eth: ["https://eth-mainnet.public.blastapi.io", "https://rpc.mevblocker.io"], ftm: ["https://rpcapi.fantom.network", "https://rpc2.fantom.network", "https://rpc3.fantom.network"],
  arb: ["https://arbitrum-one.public.blastapi.io", "https://42161.rpc.thirdweb.com"], base: ["https://base-mainnet.public.blastapi.io", "https://8453.rpc.thirdweb.com"],
  celo: ["https://forno.celo.org"], scroll: ["https://scroll-rpc.publicnode.com", "https://534352.rpc.thirdweb.com"],
  cro: ["https://evm.cronos.org"], avax: ["https://avalanche-c-chain-rpc.publicnode.com"], bsc: ["https://bsc-rpc.publicnode.com", "https://56.rpc.thirdweb.com"],
};
export const word = (h: string, i = 0) => (h && h.length >= 66 + 64 * i ? BigInt("0x" + h.slice(2 + 64 * i, 66 + 64 * i)).toString() : null);
export const hex = (n: number) => "0x" + n.toString(16);
/** These nodes take fewer questions at once. */
const batchFor = (chain: string) => ({ celo: 1, cro: 10 })[chain] ?? BATCH;
export type Call = { method: string; params: unknown[] };

/** Answers in the order of the calls. A price source that fails at a block gives null; a node that fails is asked again, or the next one is. */
export function reader(nodes: string[]) {
  let turn = 0, last = "";
  const failed = new Map<string, number>(), skip = new Set<string>(); // a node that fails five times in a row is left alone
  return async (calls: Call[]): Promise<any[]> => {
    const out: unknown[] = Array.from({ length: calls.length });
    for (let round = 0; round < 60 && out.includes(undefined); round++) {
      const open = nodes.filter((n) => !skip.has(n)), node = open[turn++ % open.length], left = calls.flatMap((c, id) => (out[id] === undefined ? [{ jsonrpc: "2.0", id, ...c }] : []));
      if (!node) throw new Error("no node is left that has these blocks");
      try {
        const r = await fetch(node, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(left), signal: AbortSignal.timeout(60_000) }), text = await r.text();
        const list = JSON.parse(text);
        if (!Array.isArray(list)) throw new Error(text.slice(0, 160));
        failed.set(node, 0);
        for (const a of list) {
          if (a.result !== undefined && a.result !== null) out[a.id] = a.result;
          else if (/revert|execution|invalid opcode/i.test(a.error?.message ?? "") && !/timeout|limit/i.test(a.error.message)) out[a.id] = null;
          else if (/block not found/i.test(a.error?.message ?? "") && calls[a.id].method === "eth_call") calls[a.id].params[1] = hex(Number(calls[a.id].params[1]) - 12); // Celo's node lacks some blocks: a minute earlier then
          else if (/missing trie|archive|pruned|not available|historical/i.test(a.error?.message ?? "") && open.length > 1) { skip.add(node); console.error(`${node}: ${a.error.message.slice(0, 80)}`); break; }
          else if (a.error && (last = JSON.stringify([a.error, calls[a.id].params]))) await new Promise((ok) => setTimeout(ok, 100)); // over its limit: slower
        }
      } catch (e) {
        failed.set(node, (failed.get(node) ?? 0) + 1);
        if (failed.get(node) === 5 && open.length > 1) { skip.add(node); console.error(`${node}: ${String(e).slice(0, 160)}`); }
      }
      if (out.includes(undefined)) await new Promise((ok) => setTimeout(ok, 500 * Math.min(round + 1, 10)));
    }
    if (out.includes(undefined)) throw new Error(`the nodes did not answer: ${last.slice(0, 300)}`);
    return out;
  };
}
export async function all(read: ReturnType<typeof reader>, calls: Call[], log: string, batch = BATCH): Promise<any[]> {
  const out: unknown[] = Array.from({ length: calls.length }), starts = Array.from({ length: Math.ceil(calls.length / batch) }, (_, i) => i * batch);
  let done = 0;
  await Promise.all(Array.from({ length: batch === 1 ? 2 : SIDE_BY_SIDE }, async () => {
    for (let at = starts.shift(); at !== undefined; at = starts.shift()) {
      (await read(calls.slice(at, at + batch))).forEach((x, i) => { out[at! + i] = x; });
      if (++done % 50 === 0) console.error(`${log}: ${done * batch} of ${calls.length}`);
    }
  }));
  return out;
}

/** The block at each moment, between blocks whose times we read, about two hours apart. So a mark can be some blocks off, on both sides. */
async function blocksAt(read: ReturnType<typeof reader>, times: number[], end: { block: number; ts: number }, batch: number) {
  const ts = async (n: number) => Number((await read([{ method: "eth_getBlockByNumber", params: [hex(n), false] }]))[0].timestamp);
  let first = end.block, reach = 200_000;
  while ((await ts(first)) > times[0]) { first = Math.max(1, first - reach); reach *= 2; }
  const n = 700, grid = Array.from({ length: n + 1 }, (_, i) => Math.round(first + ((end.block - first) * i) / n));
  const at = (await all(read, grid.map((b) => ({ method: "eth_getBlockByNumber", params: [hex(b), false] })), "blocks", batch)).map((b) => Number(b.timestamp));
  return times.map((t) => { let i = 0; while (at[i + 1] < t) i++; return Math.floor(grid[i] + ((t - at[i]) / (at[i + 1] - at[i])) * (grid[i + 1] - grid[i])); });
}

/** Celo's free node needs seconds for an answer. Its price is stored and stands for hours, with 14 digits or more, so two equal answers two hours apart mean that it stood still. */
async function sparse(ask: (marks: number[]) => Promise<(string | null)[]>, n: number, gap = 24) {
  const known = new Map<number, string | null>(), learn = async (marks: number[]) => { (await ask(marks)).forEach((p, i) => known.set(marks[i], p)); };
  let spans = Array.from({ length: Math.ceil((n - 1) / gap) }, (_, i) => [i * gap, Math.min((i + 1) * gap, n - 1)]);
  await learn([0, ...spans.map(([, b]) => b)]);
  while ((spans = spans.filter(([a, b]) => b - a > 1 && known.get(a) !== known.get(b))).length) {
    await learn(spans.map(([a, b]) => (a + b) >> 1));
    spans = spans.flatMap(([a, b]) => [[a, (a + b) >> 1], [(a + b) >> 1, b]]);
  }
  let last: string | null = null;
  return Array.from({ length: n }, (_, i) => (known.has(i) ? (last = known.get(i)!) : last));
}

const marks = (loan: number) => Array.from({ length: MARKS }, (_, i) => loan - 3600 - (MARKS - 1 - i) * STEP);
/** Tectonic's attack was wound back with its chain, the 30 days before it were not. The lender's own price contract and its market for TONIC, at a block an hour before the first loan. */
const TECTONIC = { chain: "cro", asset: "TONIC", asked: { contract: "0xd360d8cabc1b2e56ecf348bff00d2bd9f658754a", call: "0xfc57d4df000000000000000000000000fe6934fdf050854749945921faa83191bccf20ad" }, loans: [{ block: 90_891_181, ts: Date.parse("2026-08-30T12:49:39Z") / 1000 }] };
/** The price source asked at every mark. */
async function asked(id: string) {
  const saved = id === "tectonic-2026-08" ? TECTONIC : json(`prices/${id}.json`), [loan] = saved.loans, nodes = NODES[saved.chain], read = reader(nodes), times = marks(loan.ts);
  const blocks = await blocksAt(read, times, loan, batchFor(saved.chain)), { contract: to, call: data } = saved.asked;
  const ask = async (marks: number[]) => (await all(read, marks.map((i) => ({ method: "eth_call", params: [{ to, data }, hex(blocks[i])] })), id, batchFor(saved.chain))).map((h) => h && word(h));
  const every = blocks.map((_, i) => i), filled = saved.chain === "celo", prices = filled ? await sparse(ask, every.length) : await ask(every);
  return { case: id, chain: saved.chain, asset: saved.asset, asked: saved.asked, nodes, read_at: new Date().toISOString(), from: times[0], step: STEP, first_block: blocks[0], last_block: blocks.at(-1), ...(filled && { filled: "asked every two hours, and in between only where two answers differ" }), prices };
}
/** A feed that keeps its own rounds: the last round written before every mark. */
async function rounds(id: string) {
  const saved = json(`prices/${id}.json`), nodes = NODES[saved.chain], read = reader(nodes), times = marks(saved.loans[0].ts), to = saved.feed;
  const list: { ts: number; price: string }[] = [];
  for (let r = BigInt(saved.rounds[0].round); (list.at(-1)?.ts ?? Infinity) > times[0]; r -= BigInt(BATCH * SIDE_BY_SIDE)) {
    const part = Array.from({ length: BATCH * SIDE_BY_SIDE }, (_, k) => r - BigInt(k)).filter((x) => (x & ((1n << 64n) - 1n)) > 0n);
    if (!part.length) throw new Error("the feed's contract is younger than 30 days");
    const got = await all(read, part.map((x) => ({ method: "eth_call", params: [{ to, data: "0x9a6fc8f5" + x.toString(16).padStart(64, "0") }, "latest"] })), id);
    for (const h of got) if (h && Number(word(h, 3))) list.push({ ts: Number(word(h, 3)), price: word(h, 1)! });
  }
  list.push(...saved.rounds.map((x: any) => ({ ts: x.ts, price: x.price })));
  return { case: id, chain: saved.chain, asset: saved.asset, feed: to, nodes, read_at: new Date().toISOString(), from: times[0], step: STEP, rounds: list.length, prices: standing(list, times) };
}

/** Hedera: every price the oracle stored for SAUCE (its pair 425), from the public mirror node, as fetch-prices.ts reads it. */
async function bonzo() {
  const saved = json("prices/bonzo-2026-07.json"), times = marks(saved.loans[0].ts), [node] = saved.nodes, list: { ts: number; price: string }[] = [], day = 86400;
  const spans = Array.from({ length: DAYS + 1 }, (_, i) => [times[0] - day + i * day, times[0] + i * day]);
  await Promise.all(Array.from({ length: SIDE_BY_SIDE }, async () => {
    for (let span = spans.shift(); span; span = spans.shift()) {
      let next: string | null = `/api/v1/contracts/0.0.4323024/results?timestamp=gte:${span[0]}&timestamp=lt:${span[1]}&limit=100&order=asc`;
      for (let failed = 0; next; ) {
        const r: Response | null = await fetch(node + next, { signal: AbortSignal.timeout(60_000) }).catch(() => null), page: any = r?.ok ? await r.json() : null;
        if (!page) { if (++failed > 20) throw new Error("the node did not answer"); await new Promise((ok) => setTimeout(ok, 1000 * failed)); continue; }
        failed = 0;
        for (const x of page.results) {
          const words = ((x.call_result ?? "0x").slice(2).match(/.{64}/g) ?? []).map((w: string) => BigInt("0x" + w));
          if (words.length < 5) continue;
          const part = (k: number) => { const o = Number(words[1 + k]) / 32 + 1; return words.slice(o + 1, o + 1 + Number(words[o])); }, i = part(0).indexOf(425n);
          if (i >= 0) list.push({ price: String(part(1)[i]), ts: Math.floor(Number(x.timestamp)) });
        }
        next = page.links.next;
      }
      console.error(`bonzo: ${spans.length} days left, ${list.length} prices`);
    }
  }));
  return { case: "bonzo-2026-07", chain: saved.chain, asset: saved.asset, feed: saved.feed, nodes: saved.nodes, read_at: new Date().toISOString(), from: times[0], step: STEP, rounds: list.length, prices: standing(list, times) };
}
/** The last price written before every mark. */
function standing(list: { ts: number; price: string }[], times: number[]) {
  list.sort((a, b) => a.ts - b.ts);
  let i = 0;
  return times.map((t) => { while (list[i + 1]?.ts <= t) i++; return list[i].ts <= t ? list[i].price : null; });
}

if (import.meta.main) {
  const saved = existsSync(here("quiet.json.gz")) ? JSON.parse(gunzipSync(readFileSync(here("quiet.json.gz"))).toString()) : {};
  const ASKED = ["cream-2021-10", "uwu-2024-06", "inverse-2022-04", "inverse-2022-06", "resupply-2025-06", "warp-2020-12", "deus-2022-04", "polter-2024-11", "lodestar-2022-12", "moonwell-2026-08", "moola-2022-10", "rho-2024-07", "tectonic-2026-08"], FEEDS = ["venus-2022-05", "blizz-2022-05"];
  const wanted = process.argv.slice(2);
  for (const id of wanted.length ? wanted : [...ASKED, ...FEEDS, "bonzo-2026-07"]) {
    try {
      saved[id] = await (id === "bonzo-2026-07" ? bonzo() : FEEDS.includes(id) ? rounds(id) : asked(id));
      writeFileSync(here("quiet.json.gz"), gzipSync(JSON.stringify(saved, null, 1), { level: 9 }));
      console.log(`${id}: saved`);
    } catch (e) { console.error(`${id}: ${e}`); }
  }
}
