// Is this price fit to use now? One answer with its reason, out of numbers that were already read. No network and no clock in here.
// The page #/price and a service can both ask it, so they can't disagree. The decision is decide.ts, with the settings of the check for any app.
import { SETTINGS } from "../lab/settings";
import { decide, type RefPrice, type Round } from "./decide";
import { duration, pct } from "./format";

export type Answer = "ok" | "jumped" | "sources_differ" | "too_old" | "no_second_source" | "cannot_judge";
export interface Judged {
  answer: Answer;
  /** One or two sentences in plain English. */
  reason: string;
  now: bigint | null;
  /** Lowest and highest of the newest 20 prices, which is what the check hands to an app. */
  low: bigint | null;
  high: bigint | null;
  age_seconds: number | null;
  rounds: number;
  /** Of the last 20 rounds that the feed should have. Null if we don't know its beat. */
  missing: number | null;
  /** Hundredths of a percent. Null if it could not be compared. */
  from_median_bps: number | null;
  from_second_bps: number | null;
}

/** Our numbers were tested on feeds with a price every five minutes, and on no others. */
export const BEAT = 300;
export const ROUNDS = SETTINGS.records + 1;
export const HEADLINE: Record<Answer, string> = {
  ok: "Our check would let this price through now",
  jumped: "Our check would refuse it now: the price has just jumped",
  sources_differ: "Our check would refuse it now: two sources disagree",
  too_old: "Our check would refuse it now: the price is too old",
  no_second_source: "Our check would refuse it now: no second source confirms it",
  cannot_judge: "Our check would refuse it now: it can't judge this price",
};

/** `prices`: what the feed gave, in any order. `second`: a source of another company, in the same decimals, or null. `now` and `resolution` in seconds. */
export function judge({
  prices,
  second,
  now,
  resolution,
}: {
  prices: Round[];
  second: Round | null;
  now: number;
  resolution: number;
}): Judged {
  const rounds = [...prices].sort((a, b) => b.ts - a.ts).slice(0, ROUNDS),
    newest = rounds[0],
    max_age = SETTINGS.max_age;
  const refs: RefPrice[] = second ? [{ ...second, max_age }] : [];
  const v = decide(now, rounds, refs, { ...SETTINGS, resolution }),
    values = rounds.map((r) => r.price).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const age = newest ? Math.max(0, now - newest.ts) : null,
    beat = resolution === BEAT;
  const compared = v.median > 0n,
    say = (answer: Answer, reason: string): Judged => ({
      answer,
      reason,
      now: newest?.price ?? null,
      low: values[0] ?? null,
      high: values.at(-1) ?? null,
      age_seconds: age,
      rounds: rounds.length,
      missing:
        newest && beat
          ? ROUNDS - new Set(rounds.map((r) => Math.round((newest.ts - r.ts) / BEAT)).filter((n) => n < ROUNDS)).size
          : null,
      from_median_bps: compared ? v.dev_bps : null,
      from_second_bps: v.refs_used ? v.ref_dev_bps : null,
    });
  if (v.reason === "NoPrice") return say("cannot_judge", "The feed has no price for this token now.");
  if (v.reason === "BadData") return say("cannot_judge", "The feed gave a price or a time that can't be right.");
  if (v.reason === "Stale")
    return say(
      "too_old",
      `The newest price is ${duration(age!)} old. The rule takes none older than ${duration(max_age)}.`,
    );
  if (!beat)
    return say(
      "cannot_judge",
      "This feed doesn't hand out past prices, five minutes apart. The rule needs them, and we tested it only on feeds that do.",
    );
  if (v.reason === "ShortHistory")
    return say(
      "cannot_judge",
      `Only ${v.history} of the 19 prices before it are there. The rule needs ${SETTINGS.min_history}.`,
    );

  const jumped = v.dev_bps > SETTINGS.max_dev_bps,
    moved = `It is ${pct(v.dev_bps)} away from the median of the ${v.history} prices before it.`;
  if (v.tripped)
    return jumped
      ? say("jumped", `${moved} The second source doesn't show that move.`)
      : say(
          "sources_differ",
          `The second source is ${pct(v.ref_dev_bps)} away. The rule allows ${pct(SETTINGS.ref_max_dev_bps)}.`,
        );
  if (!v.refs_used) {
    const none = !second
      ? "We know of no second company with a price for this token on Stellar."
      : second.price <= 0n || second.ts > now
        ? "The second source gave a price or a time that can't be right."
        : `The second source's newest price is ${duration(now - second.ts)} old. The rule takes none older than ${duration(max_age)}.`;
    return say("no_second_source", `${none}${jumped ? ` And the price has just jumped. ${moved}` : ""}`);
  }
  return say(
    "ok",
    jumped
      ? `${moved} The second source shows the same move, so the rule takes it for real.`
      : "It is fresh, close to the prices before it, and a second company shows about the same.",
  );
}
