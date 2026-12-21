import { ledgersToHuman, type CensusSnapshot } from "../data/census";
import { factsFor } from "../data/risk";
import { Panel, StatusPill, short } from "../components/ui";

const NR = <span className="muted">not recorded</span>;

export function Risk({ data, poolId }: { data: { snapshot: CensusSnapshot }; poolId: string | null }) {
  const pools = data.snapshot.pools;
  const pool = pools.find((p) => p.id === poolId) ?? pools[0];
  const f = pool ? factsFor(pool.id) : null;

  return (
    <>
      <header className="page-head">
        <p className="kicker">04 · Risk pages</p>
        <h1>What a depositor should know before lending</h1>
        <p className="lede">One page per pool, field by field from SDF's “User transparency” list. Missing facts say so.</p>
      </header>
      <nav className="tabs" aria-label="Pools">
        {pools.map((p) => (
          <a key={p.id} href={`#/risk/${encodeURIComponent(p.id)}`} aria-current={p.id === pool?.id ? "page" : undefined}>{p.name}</a>
        ))}
      </nav>
      {pool && (
        <div className="risk-grid">
          <Panel title="Privileged roles & upgrade paths" source={data.snapshot.origin === "census" ? "MAINNET SNAPSHOT" : "SPEC SAMPLE"}>
            <dl className="kv">
              <dt>Pool</dt><dd className="mono">{short(pool.id)}</dd>
              <dt>Admin</dt><dd className="mono">{pool.admin ? short(pool.admin) : NR}</dd>
              <dt>Admin type</dt><dd>{pool.adminType ?? NR}</dd>
              <dt>Emergency delay</dt>
              <dd>{pool.delayLedgers !== null ? `${pool.delayLedgers.toLocaleString("en-US")} ledgers ≈ ${ledgersToHuman(pool.delayLedgers)}` : pool.delayNote ?? NR}</dd>
              <dt>Status</dt><dd><StatusPill status={pool.status} /></dd>
            </dl>
            {f ? <><ul className="facts">{f.roles.map((r) => <li key={r}>{r}</li>)}</ul><p className="foot first">{f.upgrade}</p></> : <p className="foot">Role details: {NR}.</p>}
          </Panel>
          <Panel title="External dependencies" source="SOURCED DOCS">
            {f?.dependencies.length ? (
              <ul className="facts">{f.dependencies.map((d) => <li key={d.id}><strong>{d.name}</strong> <span className="mono">{short(d.id)}</span><br />If it fails: {d.ifItFails}</li>)}</ul>
            ) : <p>Oracle: <span className="mono">{pool.oracle ? short(pool.oracle) : "not recorded"}</span>. Failure analysis {NR}.</p>}
          </Panel>
          <Panel title="Backstop status" source="SOURCED DOCS">
            <p>Queued for withdrawal (q4w): <strong className="mono">{pool.q4wPct !== null ? `${pool.q4wPct.toFixed(1)}%` : "not recorded"}</strong></p>
            {f && <ul className="facts">{f.backstop.map((b) => <li key={b}>{b}</li>)}</ul>}
          </Panel>
          <Panel title="Incident history" source="SOURCED DOCS">
            {f?.incidents.length ? (
              <ul className="facts">{f.incidents.map((i) => <li key={i.date}><span className="mono">{i.date}</span> {i.text} <span className="muted">({i.source})</span></li>)}</ul>
            ) : <p>No incident recorded in our sources. That is not proof none happened.</p>}
          </Panel>
          <Panel title="Known risks" source="SOURCED DOCS">
            {f ? <ul className="facts risks">{f.knownRisks.map((r) => <li key={r}>{r}</li>)}</ul> : <p>{NR}</p>}
            {f && <p className="foot">Sources: {f.sources.join("; ")}</p>}
          </Panel>
        </div>
      )}
    </>
  );
}
