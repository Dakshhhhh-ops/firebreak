import { ledgersToHuman, SECONDS_PER_LEDGER, STATUS, type CensusSnapshot } from "../data/census";
import { Panel, StatusPill, short, Ext } from "../components/ui";
import { expertContract } from "../chain/stellar";

const COVERAGE_TEXT = {
  Covered: "Firebreak lane active",
  NotCovered: "No emergency lane",
  AdminLocked: "Admin locked — no lane possible",
  Unknown: "not recorded",
} as const;

export function Census({ data }: { data: { snapshot: CensusSnapshot; error: string | null } }) {
  const { snapshot: s, error } = data;
  const slowest = s.pools.reduce<number | null>((m, p) => (p.delayLedgers !== null && (m === null || p.delayLedgers > m) ? p.delayLedgers : m), null);
  const net = s.network.toLowerCase().includes("test") ? "testnet" : "public";

  return (
    <>
      <header className="page-head">
        <p className="kicker">01 · Census</p>
        <h1>How long until someone can stop the pool?</h1>
        <p className="lede">
          Every pool below has one key that can pause borrowing. This is how long that key needs to act, read from chain.
        </p>
      </header>

      {s.origin === "spec-sample" && (
        <div className="banner" role="note">
          <strong>Sample, not the census.</strong> The census snapshot (<code>packages/census/snapshots/census-2026-12-16.json</code>) has not been
          written yet. These two rows are the mainnet readings quoted in <code>docs/SPEC.md §2</code> (ledger 66,015,084). Run{" "}
          <code>make census</code> to replace them.
          {error && <span className="banner-err"> Snapshot found but unreadable: {error}</span>}
        </div>
      )}

      {slowest !== null && (
        <div className="hero-figure" aria-label="Slowest emergency path">
          <span className="hero-num">{slowest.toLocaleString("en-US")}</span>
          <span className="hero-unit">ledgers</span>
          <span className="hero-cap">slowest emergency path in this table ≈ {ledgersToHuman(slowest)}</span>
        </div>
      )}

      <Panel
        title={`Pools (${s.pools.length})`}
        source={s.origin === "census" ? "MAINNET SNAPSHOT" : "SPEC SAMPLE"}
        sourceTitle={[s.file, s.ledger ? `ledger ${s.ledger}` : null, s.takenAt].filter(Boolean).join(" · ")}
      >
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Pool census table">
          <table>
            <caption className="sr-only">Emergency latency per pool</caption>
            <thead>
              <tr>
                <th scope="col">Pool</th>
                <th scope="col">Admin type</th>
                <th scope="col" className="num">Emergency delay</th>
                <th scope="col">Status</th>
                <th scope="col" className="num">q4w</th>
                <th scope="col">Coverage</th>
              </tr>
            </thead>
            <tbody>
              {s.pools.map((p) => (
                <tr key={p.id}>
                  <th scope="row">
                    <a href={`#/risk/${encodeURIComponent(p.id)}`}>{p.name}</a>
                    <span className="sub mono">
                      {p.id.includes("…") ? p.id : <Ext href={expertContract(p.id, net)}>{short(p.id)}</Ext>}
                    </span>
                  </th>
                  <td>
                    {p.adminType ?? <span className="muted">not recorded</span>}
                    {p.admin && <span className="sub mono">{short(p.admin)}</span>}
                  </td>
                  <td className="num">
                    {p.delayLedgers !== null ? (
                      <>
                        <span className="mono strong">{p.delayLedgers.toLocaleString("en-US")}</span> ledgers
                        <span className="sub">≈ {ledgersToHuman(p.delayLedgers)}</span>
                      </>
                    ) : (
                      <span className="crit">{p.delayNote ?? "not recorded"}</span>
                    )}
                    {p.delayLedgers !== null && p.delayNote && <span className="sub">{p.delayNote}</span>}
                  </td>
                  <td>
                    <StatusPill status={p.status} />
                    {p.status !== null && STATUS[p.status] && <span className="sub">{STATUS[p.status].meaning}</span>}
                  </td>
                  <td className="num mono">{p.q4wPct !== null ? `${p.q4wPct.toFixed(1)}%` : "—"}</td>
                  <td>
                    <span className={`cov cov-${p.coverage}`}>{COVERAGE_TEXT[p.coverage]}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="foot">
          Human time assumes ≈{SECONDS_PER_LEDGER} s per ledger. q4w = share of backstop queued for withdrawal; at ≥ 75% an admin can no longer set
          status 2. Status meanings from Blend v2 <code>pool/src/pool/status.rs</code>. Only pools reachable from the backstop or blend-utils
          contract list are enumerated.
        </p>
      </Panel>
    </>
  );
}
