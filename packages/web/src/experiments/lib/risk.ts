import { depth, type Book } from "../../lib/depth.ts";

interface Quote {
  id: string;
  price: string;
  decimals: number;
  ledger: number;
  ts: number;
}
export interface Snapshot extends Book {
  now: number;
  ledger: number;
  primary: Quote;
  reference: Quote;
  venue: { price: string; time: string; trade_id: number; url: string };
}

export const bands = [10, 25, 50, 100, 200, 500];
export const initial = { band: 100, required: 50000, maxGap: 50 };
const raw = (q: Quote) => Number(q.price) / 10 ** q.decimals;

// Advisory screen only. Age is measured at capture, never at presentation time.
export function assess(s: Snapshot, limits = initial) {
  const { band, required, maxGap } = limits;
  const book = depth(s, band);
  if (
    !book ||
    !Number.isSafeInteger(s.now) ||
    !Number.isSafeInteger(s.ledger) ||
    s.ledger <= 0 ||
    !s.primary?.id ||
    !s.reference?.id ||
    s.primary.id === s.reference.id ||
    !s.venue?.trade_id ||
    !Number.isSafeInteger(required) ||
    required < 1 ||
    !Number.isFinite(maxGap) ||
    maxGap < 0
  )
    return null;
  for (const q of [s.primary, s.reference]) {
    if (
      !Number.isSafeInteger(q.ledger) ||
      Math.abs(q.ledger - s.ledger) > 24 ||
      !Number.isInteger(q.decimals) ||
      q.decimals < 0 ||
      q.decimals > 18 ||
      !/^[1-9]\d{0,38}$/.test(q.price)
    )
      return null;
  }
  const quotes = [
    { name: "Reflector · external exchanges", price: raw(s.primary), ts: s.primary.ts },
    { name: "Reflector · Stellar DEX", price: raw(s.reference), ts: s.reference.ts },
    { name: "Coinbase · last trade", price: Number(s.venue.price), ts: Math.floor(Date.parse(s.venue.time) / 1000) },
  ];
  if (
    quotes.some(
      (q) =>
        !(q.price > 0 && Number.isFinite(q.price)) || !Number.isSafeInteger(q.ts) || s.now < q.ts || s.now - q.ts > 600,
    )
  )
    return null;
  const prices = quotes.map((q) => q.price);
  const spread = 10000 * (Math.max(...prices) / Math.min(...prices) - 1);
  const enough = book.units >= BigInt(required) * 10000000n;
  const status =
    spread > maxGap
      ? "Prices diverge"
      : enough
        ? "Both checks pass"
        : book.truncated
          ? "Depth uncertain"
          : "Insufficient bids";
  const curve = bands.map((bps) => ({ bps, amount: Number(depth(s, bps)!.units) / 1e7 }));
  return { quotes, spread, book, enough, status, curve };
}
