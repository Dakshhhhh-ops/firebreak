export const issuer = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
export const url =
  "https://horizon.stellar.org/order_book?selling_asset_type=native&buying_asset_type=credit_alphanum4&buying_asset_code=USDC&buying_asset_issuer=" +
  issuer +
  "&limit=100";
export interface Book {
  base: { asset_type: string };
  counter: { asset_type: string; asset_code: string; asset_issuer: string };
  bids: { price_r: { n: number; d: number }; amount: string }[];
}

// Horizon bids are amounts of the counter asset. Compare rational prices without rounding.
export function depth(book: Book, band: number) {
  if (
    book?.base?.asset_type !== "native" ||
    book.counter?.asset_type !== "credit_alphanum4" ||
    book.counter.asset_code !== "USDC" ||
    book.counter.asset_issuer !== issuer ||
    !Array.isArray(book.bids) ||
    !book.bids.length ||
    book.bids.length > 100 ||
    !Number.isInteger(band) ||
    band < 0 ||
    band > 10000
  )
    return null;
  let units = 0n,
    levels = 0,
    previous = null;
  const top = book.bids[0]?.price_r;
  for (const bid of book.bids) {
    const p = bid?.price_r;
    if (
      !p ||
      ![p.n, p.d].every((n) => Number.isSafeInteger(n) && n > 0) ||
      typeof bid.amount !== "string" ||
      !/^\d{1,13}\.\d{7}$/.test(bid.amount)
    )
      return null;
    if (previous && BigInt(p.n) * BigInt(previous.d) >= BigInt(previous.n) * BigInt(p.d)) return null;
    previous = p;
    if (BigInt(p.n) * BigInt(top.d) * 10000n >= BigInt(top.n) * BigInt(p.d) * BigInt(10000 - band)) {
      units += BigInt(bid.amount.replace(".", ""));
      levels++;
    }
  }
  return { units, levels, truncated: levels === 100, best: top.n / top.d };
}
