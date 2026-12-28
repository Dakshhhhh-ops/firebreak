// For the page "Famous thefts, run again": the 20 cases of eval/attacks-elsewhere with every price that the rule was asked about there, and LUNA's crash.
import { decide } from "../src/lib/decide.ts";
import { cases, loansOf } from "../../../eval/attacks-elsewhere/count.ts";
import { loansThen, LENT, pricesOf } from "../../../eval/attacks-elsewhere/quiet.ts";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

const STEP = 300, ROUNDS = 20, dir = new URL("../../../eval/attacks-elsewhere/", import.meta.url), raw = (id) => JSON.parse(readFileSync(new URL(`prices/${id}.json`, dir), "utf8"));
/** LUNA fell by more than nine tenths on every exchange, and Venus's own price source followed until it stopped. Every false alarm there falls on these days. */
const CRASH = "venus-2022-05", CRASH_FROM = Date.parse("2022-05-09T00:00:00Z") / 1000;

function asks(id) {
  const rows = [];
  // count.ts hands every row of prices to the rule. Here the rule writes them down first, so the page is asked exactly the same.
  const loans = loansOf(id, (now, rounds, refs, cfg) => { rows.push(rounds.slice(0, ROUNDS)); return decide(now, rounds, refs, cfg); });
  return loans.map(({ at, tx, size }, i) => {
    const even = rows[i].every((r, k) => r.ts === at - STEP * k);
    return { at, tx, size, prices: rows[i].map((r) => String(r.price)), ...(!even && { times: rows[i].map((r) => r.ts) }) };
  }).sort((a, b) => a.at - b.at);
}

export function famous(policy) {
  const { from } = JSON.parse(gunzipSync(readFileSync(new URL(`quiet/${CRASH}.json.gz`, dir))).toString()), first = Math.ceil((CRASH_FROM - from) / STEP) - (ROUNDS - 1);
  return {
    policy,
    cases: cases.checked.map((c) => {
      const real = c.prices === "real", file = real && existsSync(new URL(`prices/${c.id}.json`, dir)) ? raw(c.id) : null;
      return {
        id: c.id, protocol: c.protocol, chain: c.chain, asset: c.asset, unit: c.unit ?? null, decimals: c.decimals ?? 0, date: cases.entries.find((e) => e.list_index === c.list_index).date, loss_usd: c.loss_usd, returned_usd: c.returned_usd,
        price_source: c.price_source, moved_by: c.moved_by, note: c.note ?? null, url: c.sources.find((s) => s.url).url, prices: c.prices,
        // In one transaction we know how often the lender read the price, not which loan is how much of the loss.
        reads: !!file?.loans.some((l) => l.prices_in_the_transaction), asks: real ? asks(c.id) : [],
      };
    }),
    crash: { from: from + first * STEP, prices: pricesOf(CRASH).slice(first) },
    real_loans: LENT.map((id) => { const { judged, refused } = loansThen(id); return { id, protocol: cases.checked.find((c) => c.id === id).protocol, judged, refused }; }),
  };
}
