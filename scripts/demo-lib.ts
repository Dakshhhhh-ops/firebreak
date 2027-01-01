// The sums of demo.ts, apart from it so a test can check them without a network.
import { tokensOut } from "./door-lib.ts";

/** The answers that mean lock v3 refused because of the price: #8 NotCovered (a failed transaction), or a "Refused" it returns. */
export const refusedForPrice = (answer: string) => answer === "contract #8" || answer.startsWith("Refused: ");

/** XLM, in stroops, that `wallet` got out of `pools` in one transaction, from the token transfers in its result. Never below 0. */
export function taken(resultMetaXdr: string, pools: string[], xlm: string, wallet: string): bigint {
  const out = tokensOut(pools, { xlm }, resultMetaXdr, wallet).xlm ?? 0n;
  return out > 0n ? out : 0n;
}

/** Dollars for `stroops` of XLM, at the XLM price the record sized the loan with: `usd` for `amount` stroops. */
export const dollarsOf = (stroops: bigint, loan: { amount: string; usd: number }) =>
  (Number(stroops) * loan.usd) / Number(loan.amount);

const money = (usd: number) => (usd === 0 ? "$0" : `$${usd.toFixed(2)}`);
export const resultLine = (without: number, withLock: number) =>
  `${money(without)} taken without the lock, ${money(withLock)} with it`;
