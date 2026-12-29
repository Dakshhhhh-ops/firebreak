// The live heartbeat from /api/status: one line on the start page, the whole table on #/price. Read-only mainnet reads, done by the endpoint.
import { useEffect, useState } from "react";
import type { Read } from "../api/status";
import { clock, price } from "../lib/format";
import { Section, Table } from "../ui";

export interface Status {
  line: string;
  time: string;
  pools: Read[];
}
type Got = { kind: "loading" } | { kind: "error"; why: string } | { kind: "done"; s: Status; at: number };

/** Asks once a minute, as often as the endpoint's answer is kept. */
export function useStatus(get: typeof fetch = fetch): Got {
  const [got, setGot] = useState<Got>({ kind: "loading" });
  useEffect(() => {
    let stale = false;
    const ask = () =>
      get("/api/status", { signal: AbortSignal.timeout(25_000) })
        .then(async (r) => {
          const b = await r.json().catch(() => null);
          if (stale) return;
          if (r.ok && b?.pools) setGot({ kind: "done", s: b, at: Date.now() });
          else setGot({ kind: "error", why: b?.message ?? `The status answered ${r.status}.` });
        })
        .catch(() => !stale && setGot({ kind: "error", why: "The status could not be reached." }));
    ask();
    const t = setInterval(ask, 60_000);
    return () => {
      stale = true;
      clearInterval(t);
    };
  }, [get]);
  return got;
}

const ago = (time: string, now: number) => Math.max(0, Math.round((now - Date.parse(time)) / 1000));

/** One line, start page only. Its place is kept while it loads or fails, so the page never moves, and a failure says nothing alarming. */
export function HeartbeatLine({ got, now = Date.now() }: { got: Got; now?: number }) {
  const s = got.kind === "done" ? got.s : null;
  return (
    <p className="heartbeat" aria-live="polite" style={s ? undefined : { visibility: "hidden" }}>
      <span className="dot" aria-hidden="true" />
      {s ? (
        <>
          Now, on real mainnet prices, read-only: {s.line}, {ago(s.time, now)} s ago. <a href="#/price">Details</a>
        </>
      ) : (
        "Reading the pools that lend today…"
      )}
    </p>
  );
}

/** The whole table, on #/price. */
export function LiveStatus({ got }: { got: Got }) {
  return (
    <Section
      id="live"
      title="The two pools that lend today, now"
      note={
        <p>
          <a href="/api/status">JSON</a> · <a href="/api/status?format=svg">Badge</a> ·{" "}
          <a href="/api/status?format=rss">RSS</a>
        </p>
      }
    >
      <p>
        Fixed v2.1 and BLNT Fixed, read now on real mainnet prices, read-only. Neither pool uses our lock: this is what
        it would say if they did. Read again every minute.
      </p>
      <div role="status">
        {got.kind === "loading" && <p className="loading">Reading both pools…</p>}
        {got.kind === "error" && (
          <div className="missing">
            <p>
              <strong>We couldn't read the pools now.</strong> This says nothing about their prices.
            </p>
            <p>{got.why}</p>
          </div>
        )}
      </div>
      {got.kind === "done" && (
        <Table label="The lock's word on each price now" stack>
          <thead>
            <tr>
              <th>Pool</th>
              <th>Asset</th>
              <th>Newest price</th>
              <th>Middle of the 19 before</th>
              <th>Gap from the middle</th>
              <th>The lock</th>
            </tr>
          </thead>
          <tbody>
            {got.s.pools.flatMap((p) =>
              p.assets
                ? p.assets.map((a) => (
                    <tr key={p.pool + a.asset}>
                      <td className="lead">{p.name}</td>
                      <td data-l="Asset">{a.symbol}</td>
                      <td data-l="Newest price">{a.price === null ? "none" : `$${price(a.price)}`}</td>
                      <td data-l="Middle of the 19 before">{a.median === null ? "none" : `$${price(a.median)}`}</td>
                      <td data-l="Gap from the middle">{a.deviation_pct === null ? "none" : `${a.deviation_pct}%`}</td>
                      <td data-l="The lock" title={a.explanation}>
                        {a.lock === "calm" ? a.lock : <strong>{a.lock}</strong>}
                      </td>
                    </tr>
                  ))
                : [
                    <tr key={p.pool}>
                      <td className="lead">{p.name}</td>
                      <td data-l="Asset" colSpan={5}>
                        cannot judge: {p.why}
                      </td>
                    </tr>,
                  ],
            )}
          </tbody>
        </Table>
      )}
      {got.kind === "done" && (
        <p className="muted">
          Read at {clock(Date.parse(got.s.time) / 1000)} UTC. The lock refuses when the newest price is more than its
          limit away from the middle of the 19 before, or when a second source it needs is missing or disagrees.{" "}
          <img src="/api/status?format=svg" alt={`Badge: firebreak lock, ${got.s.line}`} height="20" />
        </p>
      )}
    </Section>
  );
}

export const Heartbeat = () => <HeartbeatLine got={useStatus()} />;
export const LivePools = () => <LiveStatus got={useStatus()} />;
