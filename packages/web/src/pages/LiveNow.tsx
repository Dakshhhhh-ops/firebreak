// The start page's live panel, one scroll down: what lock v3 would say now about XLM, USDC and EURC on real mainnet prices.
// The answers of /api/price, which are those of `npx firebreak-check <asset>`, so the two can't disagree. Read-only, nothing signed.
import { useEffect, useState } from "react";
import type { Answer } from "../lib/price";
import type { PriceAnswer } from "../lib/price-answer";
import { Table } from "../ui";

type Row = PriceAnswer | null;
export type Got = { kind: "loading" } | { kind: "done"; rows: Row[]; ms: number };

/** The command's own two words: it lets a price through only on `ok` and refuses everything else (packages/cli/src/check.ts). */
const SAYS: Record<Answer, string> = {
  ok: "lets it through",
  jumped: "refuses: the price jumped",
  sources_differ: "refuses: two sources disagree",
  too_old: "refuses: the price is too old",
  no_second_source: "refuses: no second source confirms it",
  cannot_judge: "refuses: it can't judge this price",
};
/** What Fixed v2.1 and BLNT Fixed lend (src/api/status.ts reads both pools: these three each). */
export const ASSETS = ["XLM", "USDC", "EURC"];
const NAMES = ASSETS;

export function LiveNowPanel({ got }: { got: Got }) {
  const rows = got.kind === "done" ? got.rows : NAMES.map(() => undefined),
    ledgers = [...new Set((got.kind === "done" ? got.rows : []).flatMap((r) => (r ? [r.ledger] : [])))];
  return (
    <section className="story-section live-now" aria-labelledby="live-now-title">
      <p className="tour-tag">Live, on real mainnet prices, read-only</p>
      <h2 id="live-now-title">What lock v3 would say now</h2>
      <p>
        The three assets in Fixed v2.1 and BLNT Fixed, the two Blend pools that lend today. Neither pool uses Firebreak:
        this is what lock v3's check would say, with the settings of its test pool. Each feed's newest price round, read
        from Stellar's main network by this site (at most a minute old) or, if it can't answer, by your browser:
        read-only, nothing signed. The same answers as <code>npx firebreak-check XLM</code>.
      </p>
      <div role="status" aria-live="polite">
        <Table label="What lock v3 would say now" stack>
          <thead>
            <tr>
              <th>Asset</th>
              <th>Newest price</th>
              <th>Gap from the median</th>
              <th>Lock v3</th>
              <th>Ledger</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={NAMES[i]}>
                <td className="lead">{NAMES[i]}</td>
                {r === undefined ? (
                  <td data-l="Lock v3" colSpan={4} className="loading">
                    Reading mainnet…
                  </td>
                ) : r === null ? (
                  <td data-l="Lock v3" colSpan={4}>
                    can't tell: mainnet could not be read. This says nothing about the price.
                  </td>
                ) : (
                  <>
                    <td data-l="Newest price">{r.price === null ? "none" : `${r.price} ${r.unit}`}</td>
                    <td data-l="Gap from the median">
                      {r.distance_from_median_pct === null ? "none" : `${r.distance_from_median_pct}%`}
                    </td>
                    <td data-l="Lock v3" title={r.explanation}>
                      {r.reason === "ok" ? SAYS.ok : <strong>{SAYS[r.reason]}</strong>}
                    </td>
                    <td data-l="Ledger">{r.ledger}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
      <p className="muted">
        Which rule: the ten-minute rule of <code>firebreak-check</code> and lock v3's test pool, which wants a second
        price at most ten minutes old. RedStone writes EURC only after it moves by a tenth of a percent, or after 12
        hours, so under this rule EURC often has no second source. The lock's own EURC settings for these pools count
        RedStone's price for 13 hours, and with them it turned away none of the real requests we replayed:{" "}
        <a href="https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/SOURCES.md#eurc">docs/SOURCES.md</a>. The
        pools' table on <a href="#/price">#/price</a> judges with the pools' own settings instead.
      </p>
      <p className="muted">
        {got.kind === "done" && ledgers.length > 0 && (
          <>
            Read at ledger {ledgers.join(", ")}, in {(got.ms / 1000).toFixed(1)} s.{" "}
          </>
        )}
        It warns only and stops nothing. <a href="#/price">Every price, and both pools</a>
      </p>
    </section>
  );
}

/** Reads once, after the first screen is drawn; the browser's reading code and the Stellar library load only if needed. */
export function LiveNow() {
  const [got, setGot] = useState<Got>({ kind: "loading" });
  useEffect(() => {
    let stale = false;
    const t0 = performance.now();
    // The site's answers are kept for a minute, so most visitors get them at once. Without them (vite preview, a failure) the browser reads.
    Promise.all(
      ASSETS.map((a) =>
        fetch(`/api/price?asset=${a}&status=200`, { signal: AbortSignal.timeout(8_000) }).then(
          (r) => r.json() as Promise<PriceAnswer & { http_status?: number }>,
        ),
      ),
    )
      .then((bs) => bs.map((b) => (b.http_status || !b.ledger ? null : b)))
      .catch(() => import("../lib/live-now").then((m) => m.readNow(ASSETS)))
      // readNow answers each failed read with null itself; this is only for code that didn't load.
      .catch(() => ASSETS.map(() => null))
      .then((rows) => !stale && setGot({ kind: "done", rows, ms: performance.now() - t0 }));
    return () => {
      stale = true;
    };
  }, []);
  return <LiveNowPanel got={got} />;
}
