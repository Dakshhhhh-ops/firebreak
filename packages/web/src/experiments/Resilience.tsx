import { PageHead } from "../PageHead";
import { useState } from "react";
import { defaults, scenarios, simulate, type Scenario, type Settings } from "./lib/resilience";
import "./resilience.css";
import { Historical, LocalRun } from "./Measured";

export function Resilience() {
  const [mode, setMode] = useState("Simulation");
  const [cfg, set] = useState(defaults);
  const r = simulate(cfg);
  const slider = (
    key: Exclude<keyof Settings, "scenario">,
    label: string,
    min: number,
    max: number,
    step = 1,
    unit = "",
  ) => (
    <label>
      {label}{" "}
      <strong>
        {cfg[key].toLocaleString("en-US")}
        {unit}
      </strong>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={cfg[key]}
        aria-label={label}
        onChange={(e) => set({ ...cfg, [key]: e.target.valueAsNumber })}
      />
    </label>
  );
  return (
    <>
      <PageHead tool="resilience" context={mode}>
        <h1>When can borrowing resume?</h1>
        <div className="lab-modes" role="group" aria-label="Evidence type">
          {["Simulation", "Historical replay", "Local failover"].map((m) => (
            <button
              key={m}
              className={mode === m ? "primary" : ""}
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
            >
              {m}
            </button>
          ))}
        </div>
        {mode === "Simulation" && (
          <p className="lede">
            A teaching model over 90 simulated minutes, with made-up prices and shorter waits than our real policy. Our
            testnet policy waits for 6 normal prices and about 30 minutes. It sends no transactions.
          </p>
        )}
      </PageHead>
      {mode === "Historical replay" ? (
        <Historical />
      ) : mode === "Local failover" ? (
        <LocalRun />
      ) : (
        <section className="section lab">
          <div className="section-head">
            <label>
              Scenario
              <select value={cfg.scenario} onChange={(e) => set({ ...cfg, scenario: e.target.value as Scenario })}>
                {Object.entries(scenarios).map(([key, [title]]) => (
                  <option key={key} value={key}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
            <p className="muted">{scenarios[cfg.scenario][1]}</p>
            {slider("alarms", "Initial copies per asset", 1, 10000)}
            {slider("hold", "Minimum hold", 0, 60, 5, " min")}
            {cfg.scenario === "watcher" && slider("watchers", "Watchers", 1, 5)}
            {r.loan && slider("delay", "Base response time", 0, 5000, 100, " ms")}
            <button onClick={() => set(defaults)}>Reset simulation</button>
          </div>
          <div className="section-body">
            <div aria-live="polite">
              <h2>{r.restricted ? "Borrowing still restricted" : "Borrowing open at 90 minutes"}</h2>
              <dl className="lab-stats">
                <div>
                  <dt>Incidents</dt>
                  <dd>{r.incidents}</dd>
                </div>
                <div>
                  <dt>Copies skipped</dt>
                  <dd>{r.duplicates.toLocaleString("en-US")}</dd>
                </div>
                <div>
                  <dt>Time restricted</dt>
                  <dd>{r.downtime} min</dd>
                </div>
              </dl>
              {r.loan && (
                <p>
                  <strong>Loan {r.loan.toLowerCase()}.</strong> A later restriction cannot reverse an earlier loan.
                </p>
              )}
              {r.missed > 0 && <p role="alert">A price spike passed without a watcher. Borrowing stayed open.</p>}
              {r.reviews > 0 && (
                <p>
                  <strong>Review requested.</strong> Repeated incidents never disable protection.
                </p>
              )}
            </div>
            <figure>
              <figcaption>Pool status every five minutes</figcaption>
              <div className="lab-track">
                {r.timeline.map((t) => (
                  <span
                    key={t.minute}
                    data-state={t.state}
                    title={t.minute + " min · " + t.state}
                    aria-label={t.minute + " min · " + t.state}
                    role="img"
                  />
                ))}
              </div>
              <div className="lab-axis">
                {[0, 30, 60, 90].map((t) => (
                  <small key={t}>{t} min</small>
                ))}
              </div>
              <div className="lab-key">
                {[...new Set(r.timeline.map((t) => t.state))].map((state) => (
                  <small key={state}>
                    <i data-state={state} />
                    {state}
                  </small>
                ))}
              </div>
            </figure>
            <h2>Event log</h2>
            <ol>
              {r.events.map((e, i) => (
                <li key={i}>
                  <span className="mono">{e.minute} min</span>
                  {e.text}
                </li>
              ))}
            </ol>
            <details>
              <summary>Model assumptions</summary>
              <p>
                Each asset starts at 100. The site’s price rule checks for a deviation above 7.5% against up to 19 prior
                rounds. Recovery needs three consecutive observations within 5% of the original baseline, a normal
                verdict and the minimum hold. Missing data interrupts that streak.
              </p>
              <p>
                The model evaluated {r.checked} observations. It groups copies by asset and round. The two timing
                scenarios use a separate millisecond clock for the first loan. Downtime uses five-minute intervals. Real
                ledger ordering, contract execution, provider load and network latency are outside this model.
              </p>
            </details>
          </div>
        </section>
      )}
    </>
  );
}
