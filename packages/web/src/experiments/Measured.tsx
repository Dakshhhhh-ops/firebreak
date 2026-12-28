import { useState } from "react";
import rawReplay from "../generated/replay.json";
import rawResults from "../generated/results.json";
import sample from "../generated/watcher.json";
import type { Replay, Results } from "../lib/data";
import { borrowsOf, type Start } from "../lib/replay";

const replay = rawReplay as Replay | null;
const results = rawResults as Results | null;
const usd = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export function Historical() {
  const [start, setStart] = useState<Start>("first_bad_round");
  const [index, setIndex] = useState(0);
  const [asset, setAsset] = useState("All");
  if (!replay || !results) return <p>Recorded replay unavailable. Rebuild with the evaluation files.</p>;
  const loans = borrowsOf(replay);
  const rows = replay.response_times.filter((r) => r.start === start);
  const row = rows[index];
  if (!row) return <p>No measured replay at this delay.</p>;
  const reservations = results.freezes.filter((f) => f.pool_asset && (asset === "All" || f.asset === asset));
  const origin = replay.starts[start];
  return (
    <>
      <section className="section lab">
        <div className="section-head">
          <h2>YieldBlox · 22 Feb 2026</h2>
          <label>
            Start the clock at
            <select
              value={start}
              onChange={(e) => {
                setStart(e.target.value as Start);
                setIndex(0);
              }}
            >
              <option value="first_bad_round">First abnormal round</option>
              <option value="accepted_round">First accepted round</option>
            </select>
          </label>
          <label>
            Response delay <strong>{row.delay_s} s</strong>
            <input
              aria-label="Response delay"
              aria-valuetext={row.delay_s + " seconds"}
              type="range"
              min={0}
              max={rows.length - 1}
              value={index}
              onChange={(e) => setIndex(e.target.valueAsNumber)}
            />
          </label>
          <button onClick={() => setIndex(rows.findIndex((r) => r.delay_s === origin.seconds_to_each_borrow[0]))}>
            Tie the first loan
          </button>
          <small>
            Ledger {origin.ledger}. Each slider position selects one recorded replay run. A tie counts as late.
          </small>
        </div>
        <div className="section-body">
          <h2>How much borrowing would the stop prevent?</h2>
          <dl className="lab-stats" aria-live="polite">
            <div>
              <dt>Blocked in replay</dt>
              <dd>{usd(row.blocked_usd)}</dd>
            </div>
            <div>
              <dt>Still borrowed</dt>
              <dd>{usd(replay.borrowed_usd_without_firebreak - row.blocked_usd)}</dd>
            </div>
          </dl>
          <table>
            <thead>
              <tr>
                <th>Loan</th>
                <th>After start</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {loans.map((loan, i) => (
                <tr key={loan.tx}>
                  <td>
                    {loan.asset} · {usd(loan.usd)}
                  </td>
                  <td>{loan.ts - origin.ts} s</td>
                  <td>{row.borrows_blocked[i] ? "Blocked" : "Borrowed"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            These are alternative outcomes from a local replay with Blend bytecode. They do not measure actual funds
            saved or network response time.
          </p>
          <details>
            <summary>Recorded inputs and assumptions</summary>
            <p>{replay.notes.real}</p>
            <p>{replay.notes.reconstructed}</p>
            <p>{replay.notes.assumed}</p>
          </details>
        </div>
      </section>
      <section className="section lab">
        <div className="section-head">
          <h2>Historical restrictions</h2>
          <label>
            Pool asset
            <select value={asset} onChange={(e) => setAsset(e.target.value)}>
              <option>All</option>
              {results.assets
                .filter((a) => a.pool_asset)
                .map((a) => (
                  <option key={a.asset}>{a.asset}</option>
                ))}
            </select>
          </label>
          <small>
            {results.holdout.rounds.toLocaleString("en-US")} rounds evaluated. This period includes the incident used
            during design.
          </small>
        </div>
        <div className="section-body">
          <h2>{reservations.length} recorded policy trips</h2>
          <p>
            What the rule would have done on recorded prices: 1 known attack, 3 other bad prints and 5 false alarms.
            Durations are per asset and may overlap.
          </p>
          <table>
            <thead>
              <tr>
                <th>Asset</th>
                <th>Ledger</th>
                <th>Duration</th>
              </tr>
            </thead>
            <tbody>
              {reservations.map((f) => (
                <tr key={f.asset + f.ledger}>
                  <td>
                    {f.asset}
                    {f.known_incident && " · Incident"}
                  </td>
                  <td>{f.ledger}</td>
                  <td>{f.open_secs == null ? "Owner review" : (f.open_secs / 60).toFixed(1) + " min"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <a href="#/policy">Run the rule with other thresholds →</a>
        </div>
      </section>
    </>
  );
}

export function LocalRun() {
  if (!sample) return <p>No local measurement has been captured.</p>;
  const ms = (us: number) => (us / 1000).toFixed(2) + " ms";
  return (
    <section className="section lab">
      <div className="section-head">
        <h2>Two watcher instances</h2>
        <small>
          {sample.host} · {sample.profile} build · {sample.captured_at.slice(0, 10)} UTC
        </small>
      </div>
      <div className="section-body">
        <h2>{sample.cycles} failover cycles passed</h2>
        <p>
          Each cycle takes one watcher offline, lets the other restrict the local Blend pool, then brings the first
          back. The test checks one incident per cycle, a rejected loan, six normal rounds and a successful loan after
          recovery.
        </p>
        <table>
          <thead>
            <tr>
              <th>Watcher step</th>
              <th>Median</th>
              <th>95th percentile</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Trigger</td>
              <td>{ms(sample.trigger_p50_us)}</td>
              <td>{ms(sample.trigger_p95_us)}</td>
            </tr>
            <tr>
              <td>Recovery</td>
              <td>{ms(sample.recover_p50_us)}</td>
              <td>{ms(sample.recover_p95_us)}</td>
            </tr>
          </tbody>
        </table>
        <p>
          One local process with two independent watcher states, native Soroban contracts and Blend pool WASM. This
          excludes signing, RPC latency, outage detection and ledger confirmation.
        </p>
        <details>
          <summary>Reproduce locally</summary>
          <p>
            From the repo root run <code>node scripts/measure-watcher.mjs</code> and rebuild the web data. This page
            displays a saved run.
          </p>
        </details>
      </div>
    </section>
  );
}
