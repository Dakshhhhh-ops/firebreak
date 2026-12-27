// Reads the prices each attacked protocol itself would have used, from free public nodes, and saves them in prices/.
//   node eval/attacks-elsewhere/fetch-prices.ts [case ...]
// Needs a network and some minutes. The count and the tests don't: they read the saved files.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const NODES = {
  eth: ["https://eth-mainnet.public.blastapi.io", "https://rpc.mevblocker.io", "https://eth-pokt.nodies.app", "https://1rpc.io/eth"],
  ftm: ["https://rpcapi.fantom.network", "https://rpc2.fantom.network", "https://rpc3.fantom.network"],
  arb: ["https://arbitrum-one.public.blastapi.io", "https://arb-pokt.nodies.app"],
  base: ["https://mainnet.base.org", "https://base.gateway.tenderly.co", "https://base-pokt.nodies.app"],
  celo: ["https://forno.celo.org", "https://1rpc.io/celo"],
  scroll: ["https://rpc.scroll.io", "https://scroll-rpc.publicnode.com", "https://1rpc.io/scroll"],
  avax: ["https://api.avax.network/ext/bc/C/rpc", "https://avalanche.gateway.tenderly.co"],
  bsc: ["https://56.rpc.thirdweb.com", "https://bsc-mainnet.public.blastapi.io", "https://bsc-rpc.publicnode.com"],
};
type Chain = keyof typeof NODES;
interface Case {
  chain: Chain;
  asset: string;
  /** What to call: the protocol's own price source, asked for the asset. */
  read: [to: string, data: string];
  /** The wrong price was made in the same transaction or block as the loan: what the source answered inside the loan. The selector of the loan, and a node that gives traces. Without it: the loans are in loans.json. */
  trace?: { tx: string[]; loan: string; node: string };
  /** The lending contract, if we also need what the lenders had before the loans in loans.json. */
  lender?: string;
}
const pad = (a: string) => BigInt(a).toString(16).padStart(64, "0"), hex = (n: number) => "0x" + n.toString(16);
const compound = (cToken: string) => "0xfc57d4df" + pad(cToken), aave = (asset: string) => "0xb3596f07" + pad(asset);
const DRPC = "https://eth.drpc.org", FTM = "https://rpcapi.fantom.network", BORROW = "0xc5ebeaec", AAVE_BORROW = "0xa415bcad";

const CASES: Record<string, Case> = {
  "cream-2021-10": { chain: "eth", asset: "yUSD", read: ["0x338eee1f7b89ce6272f302bdc4b952c13b221f1d", compound("0x4baa77013ccd6705ab0522853cb0e9d453579dd4")], trace: { tx: ["0x0fe2542079644e107cbf13690eb9c2c65963ccb79089ff96bfaf8dced2331c92"], loan: BORROW, node: DRPC } },
  "inverse-2022-04": { chain: "eth", asset: "INV", read: ["0xe8929afd47064efd36a7fb51da3f8c5eb40c4cb4", compound("0x1637e4e9941d55703a7a5e7807d6ada3f7dcd61b")], trace: { tx: ["0x600373f67521324c8068cfd025f121a0843d57ec813411661b07edc5ff781842"], loan: BORROW, node: DRPC } },
  "inverse-2022-06": { chain: "eth", asset: "yvCrv3Crypto", read: ["0xe8929afd47064efd36a7fb51da3f8c5eb40c4cb4", compound("0x1429a930ec3bcf5aa32ef298ccc5ab09836ef587")], trace: { tx: ["0x958236266991bc3fe3b77feaacea120f172c0708ad01c7a715b255f218f9313c"], loan: BORROW, node: DRPC } },
  "uwu-2024-06": { chain: "eth", asset: "sUSDe", read: ["0xac4a2ac76d639e10f2c05a41274c1af85b772598", aave("0x9d39a5de30e57443bff2a8307a4256c8797a3497")], trace: { tx: ["0x242a0fb4fde9de0dc2fd42e8db743cbc197ffa2bf6a036ba0bba303df296408b", "0xca1bbf3b320662c89232006f1ec6624b56242850f07e0f1dadbe4f69ba0d6ac3"], loan: AAVE_BORROW, node: DRPC }, lender: "0x2409af0251dcb89ee3dee572629291f9b087c668" },
  "warp-2020-12": { chain: "eth", asset: "DAI-ETH LP", read: ["0x4a224cd0517f08b26608a2f73bf390b01a6618c8", compound("0xa478c2975ab1ea89e8196811f51a7b7ade33eb11")], trace: { tx: ["0x8bb8dc5c7c830bac85fa48acad2505e9300a91c3ff239c9517d0cae33b595090"], loan: "any", node: DRPC } },
  "resupply-2025-06": { chain: "eth", asset: "cvcrvUSD", read: ["0xcb7e25fbbd8afe4ce73d7dac647dbc3d847f3c82", "0x572aae84" + pad("0x01144442fba7adccb5c9dc9cf33dd009d50a9e1d")], trace: { tx: ["0xffbbd492e0605a8bb6d490c3cd879e87ff60862b0684160d08fd5711e7a872d3"], loan: "0xd6bda0c0", node: DRPC } },
  "deus-2022-04": { chain: "ftm", asset: "USDC-DEI LP", read: ["0x8129026c585bcfa530445a6267f9389057761a00", "0xbd2a9d2c"], trace: { tx: ["0x39825ff84b44d9c9983b4cff464d4746d1ae5432977b9a65a92ab47edac9c9b5"], loan: "0xc0bf02e5", node: FTM } },
  "polter-2024-11": { chain: "ftm", asset: "BOO", read: ["0x6808b5ce79d44e89883c5393b487c4296abb69fe", aave("0x841fad6eae12c286d1fd18d1d525dffa75c7effe")], trace: { tx: ["0x5118df23e81603a64c7676dd6b6e4f76a57e4267e67507d34b0b26dd9ee10eac"], loan: AAVE_BORROW, node: FTM } },
  "lodestar-2022-12": { chain: "arb", asset: "plvGLP", read: ["0x5947189d2d7765e4f629c803581ffd06bc57de9b", compound("0xcc25dac54a1a62061b596fd3baf7d454f34c56ff")] },
  "moonwell-2026-08": { chain: "base", asset: "MAMO", read: ["0xec942be8a8114bfd0396a5052c36027f2ca6a9d0", compound("0x2f90bb22eb3979f5ffad31ea6c3f0792ca66da32")] },
  "moola-2022-10": { chain: "celo", asset: "MOO", read: ["0xba2224905ad3cdba6c1b764cd62fda52bd524d29", aave("0x17700282592d6917f6a73d0bf8accf4d578c131e")] },
  "rho-2024-07": { chain: "scroll", asset: "ETH", read: ["0x653c2d3a1e4ac5330de3c9927bb9bdc51008f9d5", compound("0x639355f34ca9935e0004e30bd77b9ce2ada0e692")] },
};

/** Feeds that stopped at their lowest price. Their own rounds say what the protocol read at any moment. */
const FEEDS: Record<string, { chain: Chain; asset: string; feed: string; until: number; oracle: string; lender?: string }> = {
  "blizz-2022-05": { chain: "avax", asset: "LUNA", feed: "0x12fe6a4df310d4ad9887d27d4fce45a6494d4a4a", until: 14625800, oracle: "0x89fc4fa08b5fcb8fa9538d6cc25b638370fc26d8", lender: "0x70bbe4a294878a14cb3cdd9315f5eb490e346163" },
  "venus-2022-05": { chain: "bsc", asset: "LUNA", feed: "0xec72d46011d67a6ac4fa7d3f476fa2049dc807ee", until: 17741700, oracle: "0xd8b6da2bfec71d684d3e2a2fc9492ddad5c3787f" },
};
const LOANS: Record<string, { tx: string; block: number; pool: string; amount: string }[]> = JSON.parse(readFileSync(new URL("loans.json", import.meta.url), "utf8"));

async function rpc(chain: Chain, method: string, params: unknown[], only?: string): Promise<any> {
  let last = "";
  for (let round = 0; round < 4; round++) for (const url of only ? [only] : NODES[chain]) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(60_000) });
      const j = await r.json();
      if (j.result !== undefined && j.result !== null) return j.result;
      last = `${url} ${JSON.stringify(j.error ?? "null")}`;
      if (/revert/i.test(last)) return null;
    } catch (e) { last = `${url} ${e}`; }
    await new Promise((r) => setTimeout(r, 400 * (round + 1)));
  }
  throw new Error(`${method}: ${last.slice(0, 200)}`);
}
const word = (h: string | null, i = 0) => (h && h.length >= 66 + 64 * i ? BigInt("0x" + h.slice(2 + 64 * i, 66 + 64 * i)) : null);
const at = async (chain: Chain, [to, data]: [string, string], block: number) => word(await rpc(chain, "eth_call", [{ to, data }, hex(block)]))?.toString() ?? null;
const block = async (chain: Chain, n: number) => { const b = await rpc(chain, "eth_getBlockByNumber", [hex(n), false]); return { n, ts: Number(b.timestamp) }; };

/** The last block at or before a moment, searched backwards from a later block. */
async function blockAt(chain: Chain, ts: number, later: { n: number; ts: number }) {
  let hi = later, lo = later, step = 400;
  while (lo.ts > ts) { hi = lo; lo = await block(chain, lo.n - step); step *= 2; }
  if (lo === hi) return lo;
  for (let i = 0; hi.n - lo.n > 1; i++) {
    const guess = i % 3 === 2 ? (lo.n + hi.n) >> 1 : lo.n + Math.floor(((ts - lo.ts) / (hi.ts - lo.ts)) * (hi.n - lo.n));
    const m = await block(chain, Math.min(hi.n - 1, Math.max(lo.n + 1, guess)));
    if (m.ts <= ts) lo = m; else hi = m;
  }
  return lo;
}
/** What the protocol's own price source said at the 19 five-minute marks before a loan, newest first. */
async function marks(chain: Chain, read: [string, string], loan: { n: number; ts: number }) {
  const out: { ts: number; block: number; price: string | null }[] = [];
  let from = loan;
  for (let k = 1; k <= 19; k++) {
    const ts = loan.ts - 300 * k;
    from = await blockAt(chain, ts, from);
    out.push({ ts, block: from.n, price: await at(chain, read, from.n) });
  }
  return out;
}
/** What the lenders had in each borrowed asset just before the first loan, and the protocol's own price for it. */
async function supplies(chain: Chain, oracle: string, pools: string[], n: number, lender?: string) {
  const out: Record<string, { supply: string; price: string | null; decimals: number }> = {};
  for (const p of new Set(pools)) {
    const ask = (to: string, data: string) => rpc(chain, "eth_call", [{ to, data }, hex(n)]), num = async (to: string, data: string) => word(await ask(to, data)) ?? 0n;
    if (lender) {
      const share = "0x" + word(await ask(lender, "0x35ea6a75" + pad(p)), 7)!.toString(16).padStart(40, "0");
      out[p] = { supply: String(await num(share, "0x18160ddd")), price: await at(chain, [oracle, aave(p)], n), decimals: Number(await num(p, "0x313ce567")) };
    } else out[p] = { supply: String((await num(p, "0x3b1d21a2")) + (await num(p, "0x47bd3718")) - (await num(p, "0x8f840ddd"))), price: await at(chain, [oracle, compound(p)], n), decimals: 36 }; // a price for one smallest unit, times 1e36
  }
  return out;
}
async function traced(c: Case, tx: string) {
  const { loan, node } = c.trace!, calls = await rpc(c.chain, "trace_transaction", [tx], node), n = Number(calls[0].blockNumber);
  const out: { call: number; loan: string; asked: string; price: string }[] = [];
  let open: any = null;
  for (const [i, x] of calls.entries()) {
    const { to, input, callType } = x.action;
    if (!input || callType === "delegatecall") continue;
    if (input.startsWith(loan) || loan === "any") open = { call: i, loan: to, asked: input.slice(10, 138) };
    if (open && to === c.read[0] && input === c.read[1] && x.result) { out.push({ ...open, price: word(x.result.output)!.toString() }); open = null; }
  }
  return { b: await block(c.chain, n), prices: out };
}

async function fetchCase(id: string) {
  const c = CASES[id], base = { case: id, chain: c.chain, asset: c.asset, asked: { contract: c.read[0], call: c.read[1] }, nodes: NODES[c.chain], read_at: new Date().toISOString() };
  if (c.trace) {
    const loans = [];
    for (const tx of c.trace.tx) {
      const { b, prices } = await traced(c, tx);
      loans.push({ tx, block: b.n, ts: b.ts, prices_in_the_transaction: prices, marks: await marks(c.chain, c.read, b) });
    }
    return { ...base, trace_from: c.trace.node, loans, ...(c.lender && { supply_before: await supplies(c.chain, c.read[0], LOANS[id].map((l) => l.pool), LOANS[id][0].block - 1, c.lender), taken: LOANS[id] }) };
  }
  const loans: unknown[] = [];
  for (const l of LOANS[id]) {
    const receipt = await rpc(c.chain, "eth_getTransactionReceipt", [l.tx]).catch(() => null);
    if (receipt && receipt.status === "0x0") continue;
    const b = await block(c.chain, l.block), worth: [string, string] = [c.read[0], c.read[1].slice(0, 10) + pad(l.pool)];
    loans.push({ tx: l.tx, block: l.block, ts: b.ts, pool: l.pool, amount: l.amount, price_of_borrowed: await at(c.chain, worth, l.block), before_block: await at(c.chain, c.read, l.block - 1), after_block: await at(c.chain, c.read, l.block), marks: await marks(c.chain, c.read, b) });
    console.log(id, l.block, new Date(b.ts * 1000).toISOString());
  }
  return { ...base, loans };
}
async function fetchFeed(id: string) {
  const f = FEEDS[id], rows: { round: string; price: string; ts: number; written?: number }[] = [];
  const last = word(await rpc(f.chain, "eth_call", [{ to: f.feed, data: "0xfeaf968c" }, hex(f.until)]))!;
  const loans = [];
  for (const l of LOANS[id]) loans.push({ ...l, ts: (await block(f.chain, l.block)).ts });
  // Every round from two hours before the first loan, newest first. The feed's address stays, but the contract behind it can be replaced:
  // the first 64 bits of a round's number say which one it is. Nobody could read the new one's rounds before the change.
  const from = loans[0].ts - 7200;
  let changed = Infinity;
  for (let r = last; (rows[0]?.ts ?? Infinity) > from; r--) {
    const x = await rpc(f.chain, "eth_call", [{ to: f.feed, data: "0x9a6fc8f5" + pad(String(r)) }, "latest"]), ts = Number(word(x, 3) ?? 0);
    if (!ts || (r & ((1n << 64n) - 1n)) === 0n) {
      let lo = LOANS[id][0].block - 5000, hi = f.until;
      const phase = async (n: number) => word(await rpc(f.chain, "eth_call", [{ to: f.feed, data: "0x58303b10" }, hex(n)]))!;
      const now = r >> 64n;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if ((await phase(m)) < now) lo = m; else hi = m; }
      changed = (await block(f.chain, hi)).ts;
      const seen = rows.filter((x) => x.ts < changed).at(-1);
      rows.splice(0, rows.length, ...rows.filter((x) => x.ts >= changed));
      if (seen) rows.unshift({ ...seen, written: seen.ts, ts: changed });
      r = word(await rpc(f.chain, "eth_call", [{ to: f.feed, data: "0xfeaf968c" }, hex(lo)]))! + 1n;
      continue;
    }
    if (ts <= changed) rows.unshift({ round: String(r), price: String(word(x, 1)), ts });
  }
  return { case: id, chain: f.chain, asset: f.asset, feed: f.feed, nodes: NODES[f.chain], read_at: new Date().toISOString(), ...(changed < Infinity && { contract_behind_the_feed_changed_at: changed }), rounds: rows, last_round_at_block: f.until, supply_before: await supplies(f.chain, f.oracle, LOANS[id].map((l) => l.pool), LOANS[id][0].block - 1, f.lender), loans };
}

/** Hedera: every price the oracle stored for SAUCE (its pair 425) in the four hours around the loans, from the public mirror node. */
async function fetchBonzo() {
  const node = "https://mainnet-public.mirrornode.hedera.com", rounds: { price: string; ts: number; tx: string }[] = [];
  let next: string | null = "/api/v1/contracts/0.0.4323024/results?timestamp=gte:1783715800&timestamp=lte:1783734200&limit=100&order=asc";
  while (next) {
    const page: any = await (await fetch(node + next)).json();
    for (const r of page.results) {
      const h = (r.call_result ?? "0x").slice(2), words = (h.match(/.{64}/g) ?? []).map((x: string) => BigInt("0x" + x));
      if (words.length < 5) continue;
      const list = (k: number) => { const o = Number(words[1 + k]) / 32 + 1; return words.slice(o + 1, o + 1 + Number(words[o])); }, i = list(0).indexOf(425n);
      if (i >= 0) rounds.push({ price: String(list(1)[i]), ts: Math.floor(Number(r.timestamp)), tx: r.hash });
    }
    next = page.links.next;
  }
  return { case: "bonzo-2026-07", chain: "hedera", asset: "SAUCE", feed: "0.0.4323024, pair 425", nodes: [node], read_at: new Date().toISOString(), rounds, loans: LOANS["bonzo-2026-07"] };
}

mkdirSync(new URL("prices/", import.meta.url), { recursive: true });
const wanted = process.argv.slice(2);
for (const id of wanted.length ? wanted : [...Object.keys(CASES), ...Object.keys(FEEDS), "bonzo-2026-07"]) {
  try {
    writeFileSync(new URL(`prices/${id}.json`, import.meta.url), JSON.stringify(await (id === "bonzo-2026-07" ? fetchBonzo() : FEEDS[id] ? fetchFeed(id) : fetchCase(id)), null, 1) + "\n");
    console.log(`${id}: saved`);
  } catch (e) { console.error(`${id}: ${e}`); }
}
