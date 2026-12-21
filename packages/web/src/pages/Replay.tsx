import { useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { cumulativeUsd, ONCHAIN_TIMELINE, type ReplayReport, type ReplayRun } from "../data/replay";
import { Code, Empty, Ext, Panel } from "../components/ui";
import { expertTx } from "../chain/stellar";

const L = (n: number) => `L${String(n).slice(-3)}`;
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const BORROW1 = ONCHAIN_TIMELINE.find((t) => t.step.startsWith("Borrow 1"))!.ledger;
const SETPRICE = ONCHAIN_TIMELINE.filter((t) => t.kind === "oracle").map((t) => t.ledger);

export function Replay({ data }: { data: { report: ReplayReport | null; error: string | null } }) {
  return (
    <>
      <header className="page-head">
        <p className="kicker">02 · Replay</p>
        <h1>22 Feb 2026: the YieldBlox drain, ledger by ledger</h1>
        <p className="lede">
          A $5.35 trade poisoned two oracle windows. Seventeen ledgers after the second one, the first borrow went out. The pool's only pause key
          needed about a week.
        </p>
      </header>

      <Panel title="Replay lab: baseline vs guarded" source={data.report ? "RECORDED" : "NOT RUN"} sourceTitle={data.report?.file}>
        {data.report ? <ReplayResult report={data.report} /> : (
          <Empty title="Replay not run yet">
            <p>
              No report at <code>target/replay/yieldblox-2026-02.json</code>, so no baseline or guarded figures are shown. Nothing here is estimated.
            </p>
            {data.error && <p className="crit">A report was found but could not be read: {data.error}</p>}
            <p>Produce it, then rebuild or reload the dashboard:</p>
            <Code>{"make replay        # or: cargo test -p replay-lab"}</Code>
          </Empty>
        )}
      </Panel>

      <Panel title="What happened on chain" source="ON-CHAIN HISTORY" sourceTitle="docs/SCOPE-V2.md §1.1, each row a mainnet tx">
        <p className="foot first">
          Headroom a brake had, counted in ledgers to borrow 1: <strong className="mono">{BORROW1 - SETPRICE[0]}</strong> from the first poisoned
          price, <strong className="mono">{BORROW1 - SETPRICE[1]}</strong> from the moment the exploit became possible.
        </p>
        <ol className="timeline">
          {ONCHAIN_TIMELINE.map((t) => (
            <li key={t.hash} className={`tl tl-${t.kind}`}>
              <span className="tl-ledger mono">{t.ledger.toLocaleString("en-US")}</span>
              <span className="tl-time mono">{t.utc} UTC</span>
              <span className="tl-step">{t.step}</span>
              <Ext href={expertTx(t.hash, "public")}>{t.hash.slice(0, 10)}…</Ext>
            </li>
          ))}
        </ol>
        <p className="foot">
          Loss figures differ by source: Blockaid ≈ $10.2M, BlockSec “exceeding $10 million”, Rekt $10.97M. The replay report, not this page,
          is the source for any Firebreak counterfactual number.
        </p>
      </Panel>
    </>
  );
}

export function ReplayResult({ report }: { report: ReplayReport }) {
  const baseline = report.runs.find((r) => !r.guarded) ?? null;
  const guarded = report.runs.filter((r) => r.guarded);
  const [sel, setSel] = useState(guarded[0]?.id ?? "");
  const run = guarded.find((r) => r.id === sel) ?? null;
  const pass = report.fidelity.status.toUpperCase() === "PASS";

  return (
    <>
      <div className="meta-row">
        <span className={`fid ${pass ? "fid-pass" : "fid-fail"}`}>
          <span aria-hidden="true">{pass ? "✓" : "✕"}</span> Fidelity {report.fidelity.status}
        </span>
        {report.priceSource && <span className="muted">USD priced with: {report.priceSource}</span>}
        {report.generatedAt && <span className="muted mono">{report.generatedAt}</span>}
      </div>
      {!pass && report.fidelity.diff.length > 0 && <Code>{report.fidelity.diff.slice(0, 20).join("\n")}</Code>}

      {guarded.length > 1 && (
        <div className="seg" role="radiogroup" aria-label="Guarded tier">
          {guarded.map((r) => (
            <button key={r.id} role="radio" aria-checked={r.id === sel} onClick={() => setSel(r.id)}>{r.label}</button>
          ))}
        </div>
      )}

      <div className="stats">
        {[baseline, run].map((r) => r && (
          <div key={r.id} className={`stat ${r.guarded ? "stat-guarded" : "stat-base"}`}>
            <p className="stat-label">{r.guarded ? "Guarded" : "Baseline"} · {r.label}</p>
            <p className="stat-num">{r.drainedUsd !== null ? usd(r.drainedUsd) : "—"}</p>
            <p className="stat-sub">
              {Object.entries(r.drained).map(([a, v]) => `${v.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${a}`).join(" · ") || "no native amounts in report"}
            </p>
          </div>
        ))}
        {run?.savedUsd != null && (
          <div className="stat stat-saved">
            <p className="stat-label">Saved (baseline − guarded)</p>
            <p className="stat-num">{usd(run.savedUsd)}</p>
            <p className="stat-sub">
              {run.tripLedger !== null && <>trip {L(run.tripLedger)} </>}
              {run.freezeLedger !== null && <>· freeze lands {L(run.freezeLedger)}</>}
            </p>
          </div>
        )}
      </div>

      {baseline && run && <DrainChart baseline={baseline} guarded={run} />}

      <div className="table-wrap" tabIndex={0} role="region" aria-label="Replayed transactions">
        <table>
          <caption className="sr-only">Replayed transactions, baseline and guarded</caption>
          <thead>
            <tr><th scope="col">Run</th><th scope="col" className="num">Ledger</th><th scope="col">Tx</th><th scope="col">Result</th><th scope="col" className="num">Drained (USD)</th></tr>
          </thead>
          <tbody>
            {[baseline, run].flatMap((r) => r ? r.txs.map((t, i) => (
              <tr key={`${r.id}-${i}`}>
                <td>{r.guarded ? "guarded" : "baseline"}</td>
                <td className="num mono">{t.ledger}</td>
                <td>{t.hash ? <Ext href={expertTx(t.hash, "public")}>{t.label}</Ext> : t.label}</td>
                <td>{t.ok ? <span className="okc">✓ ok</span> : <span className="crit">✕ {t.error ?? "reverted"}</span>}</td>
                <td className="num mono">{t.drainedUsd !== null && t.ok ? usd(t.drainedUsd) : "—"}</td>
              </tr>
            )) : [])}
          </tbody>
        </table>
      </div>

      {report.fixtures.length > 0 && (
        <details className="fixtures">
          <summary>Fixture sha256 ({report.fixtures.length})</summary>
          <ul>{report.fixtures.map((f) => <li key={f.name} className="mono"><span>{f.name}</span> {f.sha256}</li>)}</ul>
        </details>
      )}
      <p className="foot">Run it yourself: <code>make replay</code>. Counterfactual: the guardian is written into the pool's admin slot before the replay, as if the governor had adopted Firebreak.</p>
    </>
  );
}

/** Cumulative USD drained, step lines. One y-axis, two series, direct labels + legend, crosshair tooltip. */
function DrainChart({ baseline, guarded }: { baseline: ReplayRun; guarded: ReplayRun }) {
  const b = cumulativeUsd(baseline);
  const g = cumulativeUsd(guarded);
  const [hover, setHover] = useState<number | null>(null);

  const geo = useMemo(() => {
    const ledgers = [...baseline.txs, ...guarded.txs].map((t) => t.ledger).concat(ONCHAIN_TIMELINE.slice(1).map((t) => t.ledger));
    const x0 = Math.min(...ledgers) - 2, x1 = Math.max(...ledgers) + 4;
    const yMax = Math.max(1, ...(b ?? []).map((p) => p.total), ...(g ?? []).map((p) => p.total));
    return { x0, x1, yMax: niceMax(yMax) };
  }, [baseline, guarded, b, g]);

  if (!b || !g) return <p className="muted">The report has no per-tx USD values, so the chart is not drawn. See the table below.</p>;

  const W = 880, H = 300, m = { l: 64, r: 120, t: 16, b: 34 };
  const x = (l: number) => m.l + ((l - geo.x0) / (geo.x1 - geo.x0)) * (W - m.l - m.r);
  const y = (v: number) => H - m.b - (v / geo.yMax) * (H - m.t - m.b);
  const at = (pts: { ledger: number; total: number }[], l: number) => pts.filter((p) => p.ledger <= l).at(-1)?.total ?? 0;
  const path = (pts: { ledger: number; total: number }[]) => {
    let d = `M${x(geo.x0)},${y(0)}`;
    let prev = 0;
    for (const p of pts) { d += `H${x(p.ledger)}V${y(p.total)}`; prev = p.total; }
    return d + `H${x(geo.x1)}V${y(prev)}`;
  };
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * geo.yMax);
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const l = Math.round(geo.x0 + (((e.clientX - r.left) / r.width) * W - m.l) / (W - m.l - m.r) * (geo.x1 - geo.x0));
    setHover(l >= geo.x0 && l <= geo.x1 ? l : null);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      setHover((h) => Math.min(geo.x1, Math.max(geo.x0, (h ?? geo.x0) + (e.key === "ArrowRight" ? 1 : -1))));
    }
  };
  const bEnd = b.at(-1)?.total ?? 0, gEnd = g.at(-1)?.total ?? 0;

  return (
    <figure className="chart">
      <div className="legend" aria-hidden="true">
        <span><i className="sw sw-base" /> Baseline (no Firebreak)</span>
        <span><i className="sw sw-guard" /> Guarded · {guarded.label}</span>
        <span><i className="sw sw-trip" /> Trip</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" tabIndex={0} onKeyDown={key} onPointerMove={move} onPointerLeave={() => setHover(null)}
        aria-label={`Cumulative USD drained. Baseline ends at ${usd(bEnd)}, guarded ends at ${usd(gEnd)}. Use left and right arrows to inspect ledgers.`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} className="grid" />
            <text x={m.l - 8} y={y(t) + 4} textAnchor="end" className="axis">{compact(t)}</text>
          </g>
        ))}
        {ONCHAIN_TIMELINE.slice(1).map((t) => (
          <g key={t.ledger}>
            <line x1={x(t.ledger)} x2={x(t.ledger)} y1={H - m.b} y2={H - m.b + 5} className="tick" />
            <text x={x(t.ledger)} y={H - 8} textAnchor="middle" className="axis">{L(t.ledger)}</text>
          </g>
        ))}
        {guarded.tripLedger !== null && (
          <g>
            <line x1={x(guarded.tripLedger)} x2={x(guarded.tripLedger)} y1={m.t} y2={H - m.b} className="trip" />
            <text x={x(guarded.tripLedger) + 6} y={m.t + 12} className="trip-label">TRIP {L(guarded.tripLedger)}</text>
          </g>
        )}
        <path d={path(b)} className="line line-base" />
        <path d={path(g)} className="line line-guard" />
        <text x={W - m.r + 8} y={y(bEnd) + 4} className="end-label">Baseline</text>
        <text x={W - m.r + 8} y={y(gEnd) + (Math.abs(y(gEnd) - y(bEnd)) < 14 ? 18 : 4)} className="end-label">Guarded</text>
        {hover !== null && (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={m.t} y2={H - m.b} className="cross" />
            <circle cx={x(hover)} cy={y(at(b, hover))} r={5} className="dot dot-base" />
            <circle cx={x(hover)} cy={y(at(g, hover))} r={5} className="dot dot-guard" />
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className="tip" role="status" style={{ left: `${(x(hover) / W) * 100}%` }}>
          <p className="mono">ledger {hover}</p>
          <p><i className="sw sw-base" /> {usd(at(b, hover))}</p>
          <p><i className="sw sw-guard" /> {usd(at(g, hover))}</p>
        </div>
      )}
      <figcaption className="foot">Cumulative USD drained by successful txs, from the replay report. Axis ticks are the real on-chain event ledgers (6134xxxx).</figcaption>
    </figure>
  );
}

function niceMax(v: number) {
  const p = 10 ** Math.floor(Math.log10(v));
  return Math.ceil(v / p) * p;
}
const compact = (v: number) => "$" + Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v);
