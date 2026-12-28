import { decide, type Round } from "../../lib/decide";

export const scenarios = {
  storm: ["Alarm storm", "Many copies of one observation arrive together. Only the first copy needs evaluation."],
  false: ["False alarms", "Every request arrives at a normal price."],
  repeat: [
    "Repeated incidents",
    "Prices spike every 20 minutes. Longer holds can merge several spikes into one incident.",
  ],
  outage: ["Oracle outage", "Three missing rounds interrupt recovery. Time alone cannot clear the restriction."],
  crash: ["Sustained price drop", "The market settles 40% lower. The original baseline stays fixed."],
  watcher: ["Watcher failure", "One watcher goes offline for the first two rounds. A second can still respond."],
  congestion: ["RPC congestion", "The first response waits another 4 seconds. Compare it with the loan deadline."],
  neighbour: ["Second asset", "A second asset breaches the rule ten minutes later. Both must recover."],
  interrupt: ["Interrupted recovery", "A fresh breach at minute 15 interrupts the run of normal prices."],
  race: [
    "Transaction order",
    "A loan is attempted 2 seconds after the price changes. On the real network both usually land in the same 5-second ledger, and Stellar shuffles the order inside it. A prepared attacker won 26 of 40 counted races.",
  ],
} as const;
export type Scenario = keyof typeof scenarios;
export interface Settings {
  scenario: Scenario;
  alarms: number;
  watchers: number;
  delay: number;
  hold: number;
}
export const defaults: Settings = { scenario: "storm", alarms: 10000, watchers: 2, delay: 500, hold: 15 };
const config = {
  records: 19,
  min_history: 10,
  max_dev_bps: 750,
  resolution: 300,
  max_age: 360,
  ref_max_dev_bps: 600,
  require_ref: false,
};
const clamp = (n: number, lo: number, hi: number) =>
  Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : lo;
type Incident = { start: number; baseline: bigint; clean: number };
type Asset = { name: string; prices: Round[]; open?: Incident; starts: number[]; reviewing?: boolean };
const asset = (name: string): Asset => ({
  name,
  starts: [],
  prices: Array.from({ length: 19 }, (_, i) => ({ ts: 100000 - (i + 1) * 300, price: 100n })),
});

// A bounded teaching model. Use the site's real verdict function for prices.
// Scheduling, incident handling and wall-clock holds are illustrative.
export function simulate(input: Settings) {
  const s = input.scenario;
  const assets = s === "neighbour" ? [asset("A"), asset("B")] : [asset("A")];
  const hold = clamp(input.hold, 0, 60);
  const copies = clamp(input.alarms, 1, 10000);
  const watchers = clamp(input.watchers, 1, 5);
  const delay = clamp(input.delay, 0, 5000) + (s === "congestion" ? 4000 : 0);
  const events: { minute: number; text: string }[] = [];
  const timeline: { minute: number; state: string }[] = [];
  let incidents = 0,
    duplicates = 0,
    checked = 0,
    downtime = 0,
    missed = 0,
    reviews = 0;
  let loan: "Allowed" | "Blocked" | undefined;
  let restricted = false;
  for (let minute = 0; minute <= 90; minute += 5) {
    const ts = 100000 + minute * 60;
    const log = (text: string) => events.push({ minute, text });
    const online = watchers - Number(s === "watcher" && minute < 10);
    const missing = s === "outage" && minute >= 10 && minute <= 20;
    if (restricted) downtime += 5;
    if (missing) log("Feed unavailable. Recovery cannot advance.");
    if (!online) log("No watcher available to act.");
    if (s === "watcher" && minute === 0 && online) log("Backup watcher available.");
    for (const a of assets) {
      const spike =
        a.name === "B"
          ? minute === 10
          : s !== "false" &&
            (minute === 0 ||
              (s === "repeat" && minute <= 60 && minute % 20 === 0) ||
              (s === "interrupt" && minute === 15));
      const price = s === "crash" ? 60n : spike ? 150n : 100n;
      if (!missing) {
        a.prices.unshift({ ts, price });
        a.prices.length = 20;
      }
      if (!online || missing) {
        if (a.open) a.open.clean = 0;
        if (!online && spike) missed++;
        continue;
      }
      // The burst is confined to the first observation. One slot per asset and round.
      const burst = minute === 0 ? copies : 1;
      const seen = new Set<number>();
      for (let i = 0; i < burst; i++) {
        if (seen.has(ts)) {
          duplicates++;
          continue;
        }
        seen.add(ts);
        checked++;
        const v = decide(ts, a.prices, [], config);
        if (v.tripped && !a.open) {
          a.open = { start: minute, clean: 0, baseline: v.median };
          incidents++;
          log(`Asset ${a.name} opened incident ${incidents} at ${price} against a baseline of ${v.median}.`);
          a.starts = a.starts.filter((t) => minute - t < 60);
          if (!a.starts.length) a.reviewing = false;
          a.starts.push(minute);
          if (!a.reviewing && a.starts.length === 3) {
            a.reviewing = true;
            reviews++;
            log("Three openings in one hour. Request governance review.");
          }
        } else if (a.open) {
          const diff = price - a.open.baseline;
          const normal = v.reason === "Ok" && (diff < 0n ? -diff : diff) * 100n <= a.open.baseline * 5n;
          if (!normal && a.open.clean) log("Recovery interrupted. The original hold stays in place.");
          a.open.clean = normal ? a.open.clean + 1 : 0;
          if (a.open.clean >= 3 && minute - a.open.start >= hold) {
            log(`Asset ${a.name} met its recovery conditions.`);
            a.open = undefined;
          }
        }
      }
    }
    const was = restricted;
    restricted = assets.some((a) => a.open);
    if (was && !restricted) log("All assets clear. Borrowing resumes.");
    if (minute === 0 && (s === "race" || s === "congestion")) {
      loan = restricted && delay < 2000 ? "Blocked" : "Allowed";
      log(`Loan at 2,000 ms was ${loan.toLowerCase()}. Restriction at ${delay.toLocaleString("en-US")} ms.`);
    }
    if (minute === 0 && s === "false") log("Normal evidence. No incident opened.");
    const state = !online
      ? "Offline"
      : missing
        ? "No data"
        : !restricted
          ? "Open"
          : assets.every((a) => !a.open || a.open.clean > 0)
            ? "Recovering"
            : "Restricted";
    timeline.push({ minute, state });
  }
  return { timeline, events, incidents, duplicates, checked, downtime, missed, reviews, loan, restricted };
}
