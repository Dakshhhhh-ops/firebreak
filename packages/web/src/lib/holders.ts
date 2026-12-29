// How much of FixedV2.1 belongs to its largest borrower and its largest lender. No SDK here: the home page uses this too.
import { date, int } from "./format";

/** Found in the pool's public events and positions. */
export const BORROWER = "GCTSFIICPYZW2R6HWA25IWDHQYSFBJJUAXVYHGUQ7K64G54ZQ6OOJUF6",
  LENDER = "CCSPXH3TNN72F5V6N44XT3BMGH6ZO7REUEJOFLFH6AGES2HGCGESW7YF";
export interface Shares {
  xlm: number;
  usdc_debt: number;
  usdc_lent: number;
  ledger: number;
  ts?: number;
}
/** Read on mainnet with readShares in shares.ts. */
export const RECORDED: Shares = { xlm: 99.7, usdc_debt: 99.8, usdc_lent: 46.8, ledger: 66_218_471, ts: 1_798_383_832 };
export const isConcentrated = (id: string) => id === "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO";
export const sharesLine = (s: Shares) =>
  `One account holds ${s.xlm}% of the XLM in this pool and owes ${s.usdc_debt}% of the borrowed USDC. One contract supplied ${s.usdc_lent}% of the USDC (${s.ts ? `${date(s.ts)}, ` : ""}ledger ${int(s.ledger)}).`;
