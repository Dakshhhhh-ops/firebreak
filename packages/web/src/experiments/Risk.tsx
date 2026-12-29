import { PageHead } from "../PageHead";
import { useState } from "react";
import saved from "../generated/risk.json";
import { assess, bands, initial, type Snapshot } from "./lib/risk";
import "./risk.css";

const n = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: 2 });
const timestamp = (ts: number) => new Date(ts * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC";
const sample = saved as Snapshot | null;

export function Risk() {
  const [settings, set] = useState(initial);
  const report = sample && assess(sample, settings);
  if (!sample || !report)
    return (
      <PageHead tool="risk">
        <h1>Market risk unavailable</h1>
        <p>Missing, stale or inconsistent evidence. Capture a new snapshot before judging this market.</p>
      </PageHead>
    );
  const { spread, quotes, book, curve, status } = report;
  const { band, maxGap, required } = settings;
  const total = Number(book.units) / 1e7;
  const scale = Math.max(required, ...curve.map((p) => p.amount));
  return (
    <article className="risk">
      <PageHead tool="risk" context="Recorded mainnet data">
        <h1>Do the prices agree, and are there enough bids?</h1>
        <p className="lede">
          Compare three XLM prices with the USDC bids visible on Stellar. Change the limits to see when a market would
          fail either check.
        </p>
        <small>
          Snapshot · {timestamp(sample.now)} · Ledger {sample.ledger} · Read-only
        </small>
      </PageHead>
      <div className="risk-summary" aria-live="polite">
        <div className={status === "Both checks pass" ? "clear" : "warn"}>
          <small>At capture</small>
          <strong>{status}</strong>
        </div>
        <div>
          <small>Price spread</small>
          <strong>{n(spread)} bps</strong>
        </div>
        <div>
          <small>Bids within {band / 100}%</small>
          <strong>
            {book.truncated && "≥ "}
            {n(total)} USDC
          </strong>
        </div>
      </div>
      <section className="section">
        <div className="section-head">
          <h2>Test the limits</h2>
          <label>
            Maximum spread <b>{maxGap} bps</b>
            <input
              aria-label="Maximum spread"
              type="range"
              min="0"
              max="200"
              value={maxGap}
              onChange={(e) => set({ ...settings, maxGap: e.target.valueAsNumber })}
            />
          </label>
          <label>
            Minimum bids <b>{n(required)} USDC</b>
            <input
              aria-label="Minimum bids"
              type="range"
              min="1000"
              max="200000"
              step="1000"
              value={required}
              onChange={(e) => set({ ...settings, required: e.target.valueAsNumber })}
            />
          </label>
          <label>
            Below best bid
            <select value={band} onChange={(e) => set({ ...settings, band: Number(e.target.value) })}>
              {bands.map((x) => (
                <option value={x} key={x}>
                  {x / 100}%
                </option>
              ))}
            </select>
          </label>
          <button onClick={() => set(initial)}>Reset limits</button>
          <small>Example limits only. These controls never change a pool or send a transaction.</small>
        </div>
        <div className="section-body">
          <h2>How much demand sits near the best bid?</h2>
          <p>
            Best bid {book.best.toFixed(7)} USDC per XLM. The selected band includes {book.levels} of{" "}
            {sample.bids.length} recorded price levels.
          </p>
          <div className="risk-bars">
            {curve.map((p) => (
              <button key={p.bps} aria-pressed={p.bps === band} onClick={() => set({ ...settings, band: p.bps })}>
                <span>{p.bps / 100}%</span>
                <span className="risk-track">
                  <i style={{ width: (p.amount / scale) * 100 + "%" }} />
                  <em style={{ left: (required / scale) * 100 + "%" }} />
                </span>
                <span>{n(p.amount)}</span>
              </button>
            ))}
          </div>
          <small>
            Bars show cumulative USDC bids. The vertical mark is your minimum. Select any row to change the band.
          </small>
          <p>
            Orders can disappear before execution. This view excludes automated market makers and other exchanges. USDC
            bids measure visible demand, not guaranteed sale proceeds.
          </p>
        </div>
      </section>
      <section className="section">
        <div className="section-head">
          <h2>Price evidence</h2>
          <small>
            100 basis points (bps) equals 1%. The spread is the highest price divided by the lowest, minus one.
          </small>
        </div>
        <div className="section-body">
          <table>
            <thead>
              <tr>
                <th>Source</th>
                <th>Price of 1 XLM</th>
                <th>Age at capture</th>
              </tr>
            </thead>
            <tbody>
              {quotes.map((q) => (
                <tr key={q.name}>
                  <td>{q.name}</td>
                  <td>{q.price.toFixed(7)}</td>
                  <td>{sample.now - q.ts}s</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            The Stellar DEX feed quotes in USDC, the other two in US dollars. The spread counts 1 USDC as 1 dollar.
            Reflector operates both on-chain feeds. Coinbase supplies a separate trade observation and may also
            contribute to external exchange pricing. These readings do not prove three independent markets.
          </p>
          <details>
            <summary>Inspect the recorded sources</summary>
            {[sample.primary, sample.reference].map((q) => (
              <p key={q.id}>
                Ledger {q.ledger} · <code>{q.id}</code>
              </p>
            ))}
            <p>
              Coinbase XLM/USD trade {sample.venue.trade_id} · {sample.venue.time}
            </p>
            <p>Horizon XLM/USDC order book · ledger {sample.ledger} · first 100 bid levels</p>
            <a
              download="risk-snapshot.json"
              href={"data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(sample, null, 2))}
            >
              Download recorded evidence
            </a>
          </details>
        </div>
      </section>
      <section className="section">
        <h2>What would Blend do?</h2>
        <div className="section-body">
          <p>
            This screen evaluates the saved market. The experimental Blend adapter checks two contract prices and a
            reporter’s depth observation during a price read. The adapter runs only in local tests.
          </p>
          <a href="#/resilience">Compare transaction timing in the Resilience Lab →</a>
        </div>
      </section>
    </article>
  );
}
