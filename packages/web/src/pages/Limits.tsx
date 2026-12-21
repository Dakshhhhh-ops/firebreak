// Text from docs/SPEC.md §10.1–10.2: the three documented gaps of the anyone-can-trip check, and the admin-proxy trade-off.
const GAPS = [
  {
    name: "Slow manipulation",
    what: "The price drifts over many records.",
    why: "The median of the last N records moves along with the price, so no single record looks like a deviation.",
    limit: "Keeper-lane signals: borrow velocity and collateral jump. The minimum detectable move per window is stated for the chosen N and X.",
  },
  {
    name: "Poisoned source",
    what: "The feed itself is corrupted from the start.",
    why: "The check compares the feed only with its own history.",
    limit: "An optional independent SEP-40 reference (RedStone). Where no second source exists, the risk page labels the pool “single-source: permissionless trip blind to source compromise”.",
  },
  {
    name: "Griefing during a real crash",
    what: "Anyone freezes a pool while prices are genuinely falling.",
    why: "A real crash looks like a deviation.",
    limit: "Level 2 stops only new borrows: withdraw, repay and liquidation auctions continue. A permissionless trip expires after T ledgers unless the keeper quorum or the DAO confirms it, plus a per-pool cooldown. The false-freeze rate is measured on the Horizon backfill and published.",
  },
];

export function Limits() {
  return (
    <>
      <header className="page-head">
        <p className="kicker">06 · Limits</p>
        <h1>What the price check cannot see</h1>
        <p className="lede">The anyone-can-trip check is verifiable, not complete. These gaps are built into the method; more engineering time does not remove them.</p>
      </header>
      <ol className="gaps">
        {GAPS.map((g, i) => (
          <li key={g.name} className="gap">
            <p className="gap-no mono">GAP {i + 1}</p>
            <h2>{g.name}</h2>
            <p className="gap-what">{g.what}</p>
            <h3>Why the method misses it</h3>
            <p>{g.why}</p>
            <h3>What limits the damage</h3>
            <p>{g.limit}</p>
          </li>
        ))}
      </ol>
      <section className="panel">
        <header className="panel-head"><h2>Design decision: holding the Blend admin</h2></header>
        <div className="panel-body">
          <p>
            Blend v2 has no separate emergency role, so on a Blend pool the guardian becomes the admin. It is a closed, typed proxy: one wrapper for
            each of the pool's 6 admin functions, each requiring the DAO's auth; no generic passthrough; a DAO-only <code>return_admin</code> exit;
            no upgrade function. The watcher lane can only set status 2 (anyone, with on-chain evidence) or 4 (keeper quorum), never lower.
          </p>
          <p className="crit-text">Residual risk: a bug in the guardian is a bug in a pool admin. DeFindex vaults avoid this, because Firebreak takes only the EmergencyManager role there.</p>
        </div>
      </section>
    </>
  );
}
