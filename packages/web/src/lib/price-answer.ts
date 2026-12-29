// One answer about one asset, as /api/price sends it and as the package prints it with --json.
import type { Chain } from "../../../census/src/chain";
import { type Answer, HEADLINE } from "./price";
import { type Checked, feedName, isContract, keyOf, NAMED, Sources } from "./sources";

export type Word = "ok" | "would_stop" | "cannot_judge";
/** The same three words as /api/verdict. The check in a contract refuses all but `ok`: the third word means that nothing is known to be wrong with the price. */
const WORD: Record<Answer, Word> = {
  ok: "ok",
  jumped: "would_stop",
  sources_differ: "would_stop",
  too_old: "cannot_judge",
  no_second_source: "cannot_judge",
  cannot_judge: "cannot_judge",
};
export const NOTICE =
  "Warns only, stops nothing. The rule misses some attacks and gives false alarms. If every source lies for 95 minutes, it says ok. Unaudited, not advice.";

/** A whole number with `decimals` places, written out. No digit is lost. */
export function written(n: bigint, decimals: number): string {
  const s = (n < 0n ? -n : n).toString().padStart(decimals + 1, "0"),
    at = s.length - decimals,
    rest = s.slice(at).replace(/0+$/, "");
  return `${n < 0n ? "-" : ""}${s.slice(0, at)}${rest && `.${rest}`}`;
}
const pct = (bps: number | null) => (bps === null ? null : bps / 100);

/** The feeds answered, and none of them has a price for this asset. That is about the asset. Everything else that goes wrong is about the connection. */
export class NotListed extends Error {}

/** What a caller typed, as a name or an address that a feed can be asked for. Null: it can't be either. */
export function assetOf(text: string): string | null {
  if (isContract(text)) return text;
  return /^\w{1,12}$/.test(text)
    ? (Object.keys(NAMED).find((k) => k.toUpperCase() === text.toUpperCase()) ?? text.toUpperCase())
    : null;
}

export function answerFor({ token, feed, unit, decimals, judged: j, second: s, now, ledger }: Checked) {
  const show = (n: bigint | null) => (n === null ? null : written(n, decimals));
  return {
    // Never the name that a token gives itself: anyone can call a token USDC.
    verdict: WORD[j.answer],
    reason: j.answer,
    explanation: `${HEADLINE[j.answer]}. ${j.reason}`,
    notice: NOTICE,
    asset: keyOf(token),
    address: token.address,
    price: show(j.now),
    low: show(j.low),
    high: show(j.high),
    unit,
    age_seconds: j.age_seconds,
    feed: { contract: feed.address, name: feedName(feed), prices_read: j.rounds, missing: j.missing },
    second_source: s && {
      contract: s.feed.address,
      name: feedName(s.feed),
      price: show(s.price),
      unit: s.unit,
      age_seconds: s.age_seconds,
    },
    distance_from_median_pct: pct(j.from_median_bps),
    distance_from_second_source_pct: pct(j.from_second_bps),
    ledger,
    time: new Date(now * 1000).toISOString(),
  };
}
export type PriceAnswer = ReturnType<typeof answerFor>;

/** A public server further behind than this can't say what is happening now. */
const MAX_LAG_SECS = 90;
/** `s`: share one between assets, so a feed's list and decimals are read once. */
export async function priceAnswer(
  c: Chain,
  asset: string,
  clock = () => Date.now() / 1000,
  s = new Sources(c),
): Promise<PriceAnswer> {
  const r = await s.check(await s.token(asset));
  if (r === "no feed") throw new NotListed();
  if (clock() - r.now > MAX_LAG_SECS) throw new Error("the public server is behind the network");
  return answerFor(r);
}
