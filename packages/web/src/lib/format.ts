const nf = (o: Intl.NumberFormatOptions) => new Intl.NumberFormat("en-US", o);
const whole = nf({ maximumFractionDigits: 0 });
export const int = (n: number) => whole.format(n);
export const usd = (n: number) => "$" + whole.format(n);
/** Dollars, with cents while they matter: $0.42, $999.50, $1,000 */
export const usdCents = (n: number) => (n > 0 && n < 1000 ? `$${n.toFixed(2)}` : usd(n));
export const xlm = (n: number) => `${nf({ maximumFractionDigits: 2 }).format(n)} XLM`;
/** $10.9 million, $14,000 */
export const usdShort = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(2)}\u00a0million` : usd(n));
export const pct = (bps: number) => `${bps >= 10_000 ? int(bps / 100) : +(bps / 100).toFixed(1)}%`;
export const price = (n: number) => nf({ maximumSignificantDigits: n >= 1000 ? 6 : 5 }).format(n);
const iso = (ts: number) => new Date(ts * 1000).toISOString();
export const clock = (ts: number) => iso(ts).slice(11, 19);
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const date = (ts: number) => day.format(ts * 1000);
export const dateTime = (ts: number) => `${date(ts)}, ${iso(ts).slice(11, 16)}`;
export function duration(s: number) {
  const plural = (n: number, u: string) => `${n} ${u}${n === 1 ? "" : "s"}`;
  if (s < 120) return plural(Math.round(s), "second");
  if (s < 7200) return `${Math.round(s / 60)} minutes`;
  if (s < 172_800) return `${+(s / 3600).toFixed(1)} hours`;
  return `${+(s / 86_400).toFixed(1)} days`;
}
export const short = (id: string) => `${id.slice(0, 4)}…${id.slice(-4)}`;
export const count = (n: number, one: string, many = one + "s") => `${int(n)} ${n === 1 ? one : many}`;
/** Bytes as lowercase hex, two characters each. */
export const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
