import { PageHead } from "../PageHead";
import { type PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import ruleUrl from "../../rule/rule.wasm?url";
import historyJson from "../generated/history.json";
import resultsJson from "../generated/results.json";
import thresholdsJson from "../generated/thresholds.json";
import type { History, Results, Thresholds } from "../lib/data";
import { clock, count, date, dateTime, duration, int, pct, price } from "../lib/format";
import { decode, type Freeze, gunzip, loadRule, type RuleCfg, type Ticks, toUsd } from "../lib/rule";
import { policyProblems } from "../../../sdk/src/policy";
import { fetchRetry } from "../../../census/src/transport";
import { policyNumbers } from "../lib/policies";
import { Export, Missing, Section, Table } from "../ui";

const history = historyJson as unknown as History | null;
const thresholds = thresholdsJson as unknown as Thresholds | null;
const results = resultsJson as unknown as Results | null;

export function Policy() {
  return (
    <>
      <PageHead tool="policy" context="Historical simulation">
        <h1>See what a policy would have done before you give it any power</h1>
        <p className="lede">
          Pick an asset from the YieldBlox pool and set the rule. The page runs it over every price we recorded from the
          Reflector feed, with the contract's own rule code, compiled for the browser.
        </p>
      </PageHead>
      {history && thresholds ? (
        <Builder h={history} th={thresholds} />
      ) : (
        <Missing file={history ? "eval/thresholds.json" : "crates/backfill/data"}>
          The price history or the thresholds are missing.
        </Missing>
      )}
    </>
  );
}

const DEVS = [100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000];
const RECORDS = [6, 9, 12, 15, 19];
const HOLDS = [1, 360, 720, 4320, 17280];
type Loaded = { asset: string; ticks: Ticks; run: (c: RuleCfg) => Freeze[] };

function Builder({ h, th }: { h: History; th: Thresholds }) {
  const committed = {
    dev: th.policy.max_dev_bps,
    records: th.policy.records,
    hold: th.policy.min_hold_ledgers,
    level: 2,
  };
  const [asset, setAsset] = useState(h.assets.find((a) => a.name === "USTRY")?.name ?? h.assets[0].name);
  const [set, setSet] = useState(committed);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stale = false;
    const get = async (url: string) => {
      const r = await fetchRetry(url, undefined, 4);
      if (!r.ok) throw new Error(`${url} answered ${r.status}`);
      return r.arrayBuffer();
    };
    const file = h.assets.find((a) => a.name === asset)!.file;
    setError(null);
    (async () => {
      const [wasm, packed] = await Promise.all([get(ruleUrl), get(`${import.meta.env.BASE_URL}history/${file}`)]);
      const ticks = decode(await gunzip(packed));
      const run = await loadRule(wasm, ticks, th.calibration.unresolved_after_ledgers);
      if (!stale) setLoaded({ asset, ticks, run });
    })().catch((e) => !stale && setError(e.message));
    return () => {
      stale = true;
    };
  }, [asset, h, th, attempt]);

  const cfg = {
    records: set.records,
    min_history: Math.floor(set.records / 2),
    max_dev_bps: set.dev,
    max_age: th.policy.max_age,
    resolution: th.policy.resolution,
    normal_rounds: th.policy.normal_rounds,
    band_bps: set.dev,
    min_hold_ledgers: set.hold,
  };
  const numbers = policyNumbers(cfg, set.level);
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- `cfg` is made from `set` and fixed numbers
  const freezes = useMemo(() => loaded?.run(cfg) ?? [], [loaded, set]);
  const changed = JSON.stringify(set) !== JSON.stringify(committed);
  const withOwn = (list: number[], v: number) => [...new Set([...list, v])].sort((a, b) => a - b);
  const devs = withOwn(DEVS, committed.dev);

  return (
    <>
      <form className="controls" onSubmit={(e) => e.preventDefault()}>
        <label>
          Asset
          <select value={asset} onChange={(e) => setAsset(e.target.value)}>
            {h.assets.map((a) => (
              <option key={a.name} value={a.name}>
                {a.name}
                {a.pool ? "" : " (not in the pool, very thin market)"}
              </option>
            ))}
          </select>
        </label>
        <label className="grow">
          Stop when a price is more than <output>{pct(set.dev)}</output> from normal
          <input
            type="range"
            min={0}
            max={devs.length - 1}
            value={devs.indexOf(set.dev)}
            aria-valuetext={pct(set.dev)}
            onChange={(e) => setSet({ ...set, dev: devs[Number(e.target.value)] })}
          />
        </label>
        <label>
          "Normal" is the median of
          <select value={set.records} onChange={(e) => setSet({ ...set, records: Number(e.target.value) })}>
            {withOwn(RECORDS, committed.records).map((r) => (
              <option key={r} value={r}>
                the last {r} prices ({Math.round((r * th.policy.resolution) / 60)} min)
              </option>
            ))}
          </select>
        </label>
        <label>
          Stay stopped for at least
          <select value={set.hold} onChange={(e) => setSet({ ...set, hold: Number(e.target.value) })}>
            {withOwn(HOLDS, committed.hold).map((l) => (
              <option key={l} value={l}>
                {l === 1 ? "no minimum" : `${int(l)} ledgers (${duration(l * 5)})`}
              </option>
            ))}
          </select>
        </label>
        <label>
          What the stop does
          <select value={set.level} onChange={(e) => setSet({ ...set, level: Number(e.target.value) })}>
            <option value={2}>Stops new borrowing</option>
            <option value={4}>Stops borrowing and deposits</option>
          </select>
        </label>
        <button type="button" disabled={!changed} onClick={() => setSet(committed)}>
          {changed ? "Back to our thresholds" : "These are our thresholds"}
        </button>
      </form>
      {error && (
        <div className="missing">
          <p>
            <strong>The price history didn't load.</strong> We tried four times.
          </p>
          <p className="mono">{error}</p>
          <button onClick={() => setAttempt(attempt + 1)}>Try again</button>
        </div>
      )}
      {!loaded && !error && <p className="loading">Loading price history…</p>}
      {loaded && (
        <Outcome
          key={loaded.asset}
          d={loaded}
          freezes={freezes}
          split={h.split_ts}
          level={set.level}
          busy={loaded.asset !== asset}
        />
      )}
      <Section
        id="export"
        title="Take it with you"
        note="A new policy always starts in Shadow. Only the owners can switch it to Active, with a separate signed call."
      >
        <p>
          These are the values for the engine's <code>set_policy</code> call. The feed address, the asset and any second
          prices are yours to add. For a file with the feeds filled in, <a href="#/check">check a pool</a>.
        </p>
        <p>
          If you add a second price, it may differ from the feed's normal price by at most{" "}
          {pct(numbers.ref_max_dev_bps)}. That is just under the limit the contract sets for this rule.
        </p>
        <Export
          name="firebreak-policy-numbers.json"
          data={numbers}
          problems={policyProblems({ feed: "", feed_asset: { Other: asset }, ...numbers })}
        />
      </Section>
    </>
  );
}

function Outcome({
  d,
  freezes,
  split,
  level,
  busy,
}: {
  d: Loaded;
  freezes: Freeze[];
  split: number;
  level: number;
  busy: boolean;
}) {
  const { ticks: t } = d;
  const rows = freezes.map((f) => ({
    ...f,
    start: t.close[f.from],
    secs: t.close[f.to] - t.close[f.from],
    price: toUsd(t.price[f.from]),
  }));
  const before = rows.filter((r) => r.start < split).length;
  const total = rows.reduce((n, r) => n + r.secs, 0);
  const longest = Math.max(0, ...rows.map((r) => r.secs));
  // The first bad price of the February attack, as the evaluation marked it.
  const attack = d.asset === "USTRY" ? results?.freezes.find((f) => f.known_incident) : undefined;
  const caught = attack && rows.find((r) => t.ledger[r.from] <= attack.ledger && attack.ledger <= t.ledger[r.to]);
  const what = level === 2 ? "borrowing" : "borrowing and deposits";
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(-10);
  return (
    <div aria-busy={busy} className={busy ? "busy" : undefined}>
      <History t={t} asset={d.asset} rows={rows} split={split} />
      <Section
        id="modes"
        title="Shadow and Active"
        note={
          <p>
            This assumes somebody triggers at every bad price straight away and the stop lands before any loan.{" "}
            <a href="#/evidence/prepared">A prepared attacker can win that race</a>. {int(before)} of the incidents fall
            before {date(split)}, the period we used to choose our thresholds.
          </p>
        }
      >
        <Table label="Shadow compared with Active">
          <thead>
            <tr>
              <td style={{ borderBottom: "1.5px solid var(--ink)" }} />
              <th scope="col">Shadow</th>
              <th scope="col">Active</th>
            </tr>
          </thead>
          <tbody aria-live="polite">
            <tr>
              <th scope="row">Incidents recorded</th>
              <td>{int(rows.length)}</td>
              <td>{int(rows.length)}</td>
            </tr>
            <tr>
              <th scope="row">Times {what} stopped</th>
              <td>0</td>
              <td>{int(rows.length)}</td>
            </tr>
            <tr>
              <th scope="row">Time stopped in total</th>
              <td>none</td>
              <td>{rows.length ? duration(total) : "none"}</td>
            </tr>
            <tr>
              <th scope="row">Longest stop</th>
              <td>none</td>
              <td>{rows.length ? duration(longest) : "none"}</td>
            </tr>
            {attack && (
              <tr>
                <th scope="row">February attack</th>
                <td>{caught ? `Recorded at ${clock(caught.start)}. The pool stays open` : "Missed"}</td>
                <td>{caught ? `Stopped at ${clock(caught.start)}, before the first borrow` : "Missed"}</td>
              </tr>
            )}
            <tr>
              <th scope="row">What you hand over</th>
              <td>Nothing. The pool never hears from Firebreak</td>
              <td>The pool's admin role, held by the emergency stop's contract</td>
            </tr>
          </tbody>
        </Table>
      </Section>
      <Section
        id="list"
        title="Every incident"
        note={<p>Unless an attack is known, treat each one as a false alarm.</p>}
      >
        {rows.length === 0 ? (
          <p>
            None. With these settings nothing would have tripped
            {attack ? ", and that includes the February attack" : ""}.
          </p>
        ) : (
          <>
            <Table stack label="Incidents under this policy">
              <thead>
                <tr>
                  <th>Date (UTC)</th>
                  <th>Price</th>
                  <th>Normal</th>
                  <th>Apart</th>
                  <th>Lasted</th>
                  <th>Ended</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.from}>
                    <td className="lead">{dateTime(r.start)}</td>
                    <td data-l="Price">{price(r.price)}</td>
                    <td data-l="Normal">{price(r.median)}</td>
                    <td data-l="Apart">{pct(r.dev_bps)}</td>
                    <td data-l="Lasted" className="nowrap">
                      {duration(r.secs)}
                    </td>
                    <td data-l="Ended">
                      {r === caught
                        ? "The February attack"
                        : r.outcome === "recovered"
                          ? "Price recovered"
                          : r.outcome === "dao"
                            ? "Left to the owners"
                            : "Still open"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
            {rows.length > 10 && (
              <button onClick={() => setAll(!all)}>
                {all ? "Show the newest 10" : `Show all ${int(rows.length)}`}
              </button>
            )}
          </>
        )}
      </Section>
    </div>
  );
}

const BUCKETS = 600;

function History({
  t,
  asset,
  rows,
  split,
}: {
  t: Ticks;
  asset: string;
  rows: { start: number; secs: number; price: number }[];
  split: number;
}) {
  const [at, setAt] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const first = t.ts[0],
    last = t.ts[t.n - 1],
    span = last - first;
  const { path, lo, hi, y } = useMemo(() => {
    const p = Array.from(t.price, toUsd);
    const sorted = Float64Array.from(p).sort();
    // The middle 99% sets the scale. Prices beyond it are marked at the edge, or one bad print would flatten the rest.
    const q1 = sorted[Math.floor(t.n * 0.005)],
      q2 = sorted[Math.floor(t.n * 0.995)];
    const pad = Math.max((q2 - q1) * 0.15, q2 * 0.01);
    const lo = Math.max(0, q1 - pad),
      hi = q2 + pad;
    const y = (v: number) => 100 - (100 * (Math.min(hi, Math.max(lo, v)) - lo)) / (hi - lo);
    const min = new Float64Array(BUCKETS).fill(Infinity),
      max = new Float64Array(BUCKETS).fill(-Infinity);
    for (let i = 0; i < t.n; i++) {
      const b = Math.min(BUCKETS - 1, Math.floor(((t.ts[i] - first) / span) * BUCKETS));
      min[b] = Math.min(min[b], p[i]);
      max[b] = Math.max(max[b], p[i]);
    }
    let path = "";
    for (let b = 0; b < BUCKETS; b++)
      if (max[b] >= min[b]) path += `${path ? "L" : "M"}${b},${y(max[b]).toFixed(2)}L${b},${y(min[b]).toFixed(2)}`;
    return { path, lo, hi, y };
  }, [t, first, span]);
  const x = (ts: number) => (100 * (ts - first)) / span;
  const months: number[] = [];
  for (const d = new Date(first * 1000); ;) {
    d.setUTCMonth(d.getUTCMonth() + 1, 1);
    d.setUTCHours(0, 0, 0, 0);
    if (d.getTime() / 1000 > last) break;
    months.push(d.getTime() / 1000);
  }
  const outside = rows.filter((r) => r.price > hi || r.price < lo);
  const move = (e: PointerEvent) => {
    const b = box.current!.getBoundingClientRect();
    const ts = first + Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)) * span;
    let a = 0,
      z = t.n - 1;
    while (a < z) {
      const m = (a + z) >> 1;
      if (t.ts[m] < ts) a = m + 1;
      else z = m;
    }
    setAt(a);
  };
  return (
    <figure className="history">
      <figcaption>
        <strong>{asset} price in USDC</strong>
        <span>
          {at === null
            ? `${int(t.n)} prices, ${date(first)} to ${date(last)}`
            : `${price(toUsd(t.price[at]))} on ${dateTime(t.ts[at])}`}
        </span>
      </figcaption>
      <div className="plot" ref={box} onPointerMove={move} onPointerLeave={() => setAt(null)}>
        {[0.15, 0.5, 0.85].map((k) => {
          const v = lo + (hi - lo) * k;
          return (
            <span key={k} className="grid" style={{ top: `${y(v)}%` }}>
              <i>{price(+v.toPrecision(3))}</i>
            </span>
          );
        })}
        <span className="split-line" style={{ left: `${x(split)}%` }}>
          <i>new data from here</i>
        </span>
        <svg
          viewBox={`0 0 ${BUCKETS} 100`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`${asset} price history. The incidents are listed in the table below.`}
        >
          <path d={path} />
        </svg>
        {outside.map((r) => (
          <span
            key={r.start}
            className={`off ${r.price > hi ? "up" : "down"}`}
            style={{ left: `${x(r.start)}%` }}
            title={`${price(r.price)}, off the scale`}
          >
            {outside.length <= 3 && <i className={x(r.start) > 80 ? "flip" : ""}>{price(r.price)}</i>}
          </span>
        ))}
        {at !== null && <span className="hair" style={{ left: `${x(t.ts[at])}%` }} />}
      </div>
      <div className="strip" aria-hidden="true">
        {rows.map((r) => (
          <span
            key={r.start}
            style={{ left: `${x(r.start)}%`, width: `${(100 * r.secs) / span}%` }}
            title={`${dateTime(r.start)}, ${duration(r.secs)}`}
          />
        ))}
      </div>
      <p className="strip-label">
        {count(rows.length, "incident")}, drawn to length.{outside.length > 0 && " Arrows mark prices off the scale."}
      </p>
      <div className="ticks" aria-hidden="true">
        {months.map((m, i) => (
          <span key={m} className={i % 3 ? "minor" : ""} style={{ left: `${x(m)}%` }}>
            {date(m).split(" ")[1]}
          </span>
        ))}
      </div>
    </figure>
  );
}
