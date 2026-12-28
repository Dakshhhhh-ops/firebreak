import { addr, type Chain } from "../../../census/src/chain";
import type { PoolRow } from "../../../census/src/pool";
import { BORROWER, LENDER, type Shares } from "./holders";

const XLM = "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA",
  USDC = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
interface Positions {
  collateral: Record<string, bigint>;
  liabilities: Record<string, bigint>;
  supply: Record<string, bigint>;
}
interface Reserve {
  config: { index: number };
  data: { b_supply: bigint; d_supply: bigint };
}

/** The two shares as they are now: four reads. */
export async function readShares(c: Chain, p: PoolRow): Promise<Shares> {
  const [b, l, xlm, usdc] = await Promise.all([
    c.call(p.id, "get_positions", addr(BORROWER)),
    c.call(p.id, "get_positions", addr(LENDER)),
    c.call(p.id, "get_reserve", addr(XLM)),
    c.call(p.id, "get_reserve", addr(USDC)),
  ]);
  if (!b.ok || !l.ok || !xlm.ok || !usdc.ok) throw new Error("the positions could not be read");
  const x = xlm.value as Reserve,
    u = usdc.value as Reserve,
    borrower = b.value as Positions,
    lender = l.value as Positions;
  const given = (q: Positions, i: number) => (q.collateral[i] ?? 0n) + (q.supply[i] ?? 0n);
  // Rounded down, so 99.96% is not shown as all of it.
  const pct = (part: bigint, all: bigint) => (all ? Number((part * 1000n) / all) / 10 : 0);
  return {
    xlm: pct(given(borrower, x.config.index), x.data.b_supply),
    usdc_debt: pct(borrower.liabilities[u.config.index] ?? 0n, u.data.d_supply),
    usdc_lent: pct(given(lender, u.config.index), u.data.b_supply),
    ledger: usdc.latestLedger,
  };
}
