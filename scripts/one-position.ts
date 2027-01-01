// How much of Fixed v2.1 belongs to one account: its share of the XLM and of the USDC debt, read from the main network now.
//   npm ci --prefix packages/census && node scripts/one-position.ts
// Reads only, needs no key. The site's check page does the same in packages/web/src/lib/shares.ts.
import { readFileSync } from "node:fs";
import { Chain, MAINNET_RPC_BACKUP, addr } from "../packages/census/src/chain.ts";
import { KNOWN_V2_POOLS } from "../packages/census/src/pool.ts";
import { liveTransport } from "../packages/census/src/transport.ts";

const POOL = KNOWN_V2_POOLS["FixedV2.1"],
  web = (file: string) => readFileSync(new URL(`../packages/web/src/lib/${file}`, import.meta.url), "utf8");
const [, account] = web("holders.ts").match(/BORROWER = "(\w+)"/)!,
  [, xlm, usdc] = web("shares.ts").match(/XLM = "(\w+)",\s*USDC = "(\w+)"/)!;
const c = new Chain(liveTransport(), MAINNET_RPC_BACKUP);
const read = async (fn: string, id: string): Promise<any> => {
  const r = await c.call(POOL, fn, addr(id));
  if (!r.ok) throw new Error(`${fn} could not be read`);
  return r.value;
};
const has = await read("get_positions", account),
  x = await read("get_reserve", xlm),
  u = await read("get_reserve", usdc);
// Rounded down, so 99.96% is not shown as all of it.
const pct = (part: bigint, all: bigint) => Number((part * 1000n) / all) / 10;
const i = x.config.index,
  j = u.config.index;
console.log(
  `One account holds ${pct((has.collateral[i] ?? 0n) + (has.supply[i] ?? 0n), x.data.b_supply)}% of the XLM in Fixed v2.1 and owes ${pct(has.liabilities[j] ?? 0n, u.data.d_supply)}% of its USDC debt (ledger ${c.latestLedger}).`,
);
