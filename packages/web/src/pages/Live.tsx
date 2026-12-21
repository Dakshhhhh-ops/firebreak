import { type ReactNode, useCallback, useEffect, useState } from "react";
import deploymentJson from "../generated/deployment.json";
import { addr, connect, Refused, send, simulate, stellarAsset, u32 } from "../lib/chain";
import thresholdsJson from "../generated/thresholds.json";
import type { Deployment, Thresholds } from "../lib/data";
import { clock, count, dateTime, duration, int, pct, price, short } from "../lib/format";
import { ContractLink, Missing, Section, Table, Tx } from "../ui";

const deployment = deploymentJson as unknown as Deployment | null;
const tested = (thresholdsJson as unknown as Thresholds | null)?.policy;

const STATUS: Record<number, [string, string]> = {
  0: ["Borrowing is open", "Admin Active"], 1: ["Borrowing is open", "Active"], 2: ["New borrowing is stopped", "Admin On Ice"],
  3: ["New borrowing is stopped", "On Ice"], 4: ["Borrowing and deposits are stopped", "Admin Frozen"], 5: ["Borrowing and deposits are stopped", "Frozen"], 6: ["The pool is being set up", "Setup"],
};
const REASON = ["The price is normal", "The price is too far from its recent median", "Independent prices disagree with the feed", "The newest price is too old to count as evidence", "There is too little price history to judge", "The feed has no price", "The feed returned bad data"];
const OUTCOME = ["Open", "Closed: prices recovered", "Closed by the owners", "Replaced by an Active incident"];

interface PolicyOnChain { feed: string; feed_asset: [string, string]; records: number; min_history: number; max_dev_bps: number; max_age: bigint; refs: unknown[]; require_ref: boolean; level: number; min_hold_ledgers: number; normal_rounds: number; band_bps: number }
interface Verdict { tripped: boolean; reason: number; current: bigint; median: bigint; dev_bps: number }
interface Incident { id: number; mode: number; price: bigint; baseline: bigint; dev_bps: number; opened_ledger: number; opened_ts: bigint; closed_ledger: number; outcome: number; prev_status: number; new_status: number }
interface State { ledger: number; status: number; mode: number | null; policy: PolicyOnChain | null; verdict: Verdict | null; lastTs: number | null; decimals: number; open: Incident | null; incidents: Incident[]; count: number }

const SHOWN = 5;

async function readState(pool: string, engine: string, asset: string): Promise<State> {
  const key = [addr(pool), addr(asset)];
  const [cfg, mode, policy, n, open] = await Promise.all([
    simulate<{ status: number }>(pool, "get_config"),
    simulate<number | null>(engine, "mode", key),
    simulate<PolicyOnChain | null>(engine, "policy", key),
    simulate<number>(engine, "incident_count"),
    simulate<Incident | null>(engine, "open_incident", key),
  ]);
  const p = policy.value ?? null;
  const ids = Array.from({ length: Math.min(n.value, SHOWN) }, (_, i) => n.value - i);
  const [verdict, feed, incidents] = await Promise.all([
    p && simulate<Verdict>(engine, "check", key).then((r) => r.value),
    p && Promise.all([simulate<{ timestamp: bigint } | null>(p.feed, "lastprice", [stellarAsset(asset)]), simulate<number>(p.feed, "decimals")]),
    Promise.all(ids.map((id) => simulate<Incident>(engine, "incident", [u32(id)]).then((r) => r.value))),
  ]);
  return {
    ledger: cfg.ledger, status: cfg.value.status, mode: mode.value ?? null, policy: p, verdict, open: open.value ?? null, incidents, count: n.value,
    lastTs: feed?.[0].value ? Number(feed[0].value.timestamp) : null, decimals: feed?.[1].value ?? 14,
  };
}

export function Live() {
  const d = deployment, c = d?.contracts;
  return (
    <>
      <header className="page-head">
        <h1>Ask the contract to stop this pool. It should refuse.</h1>
        <p className="lede">
          This is a lending pool on Stellar's test network with Firebreak as its admin. It runs the same Blend contract code as the real pools. The
          tokens are worth nothing, we write the prices ourselves, and the owners' vote is replaced by one ordinary account.
        </p>
      </header>
      {d && c?.pool && c.policy_engine && c.guardian && c.token_ustry
        ? <Pool d={d} pool={c.pool.id} engine={c.policy_engine.id} asset={c.token_ustry.id} />
        : <Missing file="deployments/testnet.json">The testnet contracts are not listed.</Missing>}
      <Recorded d={d} />
      {c && <Section id="contracts" title="Contracts" note={<p>From <code>deployments/testnet.json</code></p>}>
        <Table label="Deployed contracts"><thead><tr><th>Contract</th><th>Address</th><th>What it is</th></tr></thead>
          <tbody>{["pool", "guardian", "policy_engine", "test_feed"].filter((k) => c[k]).map((k) => <tr key={k}><td>{k.replace("_", " ")}</td><td><ContractLink id={c[k].id} /></td><td>{c[k].note ?? "Reads the evidence and keeps the policy and the incidents."}</td></tr>)}</tbody></Table>
      </Section>}
    </>
  );
}

type Result = { kind: "refused"; error: Refused } | { kind: "sent"; hash: string; fn: string } | { kind: "ready"; fn: string } | { kind: "failed"; message: string };

function Pool({ d, pool, engine, asset }: { d: Deployment; pool: string; engine: string; asset: string }) {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wallet, setWallet] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const refresh = useCallback(async () => {
    try {
      setState(await readState(pool, engine, asset));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [pool, engine, asset]);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => document.visibilityState === "visible" && void refresh(), 20_000);
    return () => clearInterval(t);
  }, [refresh]);

  async function run(stage: string, job: () => Promise<Result | void>) {
    setBusy(stage);
    setResult(null);
    try {
      const r = await job();
      if (r) setResult(r);
    } catch (e) {
      setResult(e instanceof Refused ? { kind: "refused", error: e } : { kind: "failed", message: (e as Error)?.message ?? "The wallet window was closed." });
    }
    setBusy(null);
    void refresh();
  }
  const key = [addr(pool), addr(asset)];
  /** Anyone's call: ask first without sending, and send only if the contract would accept. */
  const ask = (fn: "trigger" | "recover") => run("Asking the contract", async () => {
    await simulate(engine, fn, key);
    if (!wallet) return { kind: "ready", fn };
    return { kind: "sent", fn, hash: await send(wallet, engine, fn, key, setBusy) };
  });
  const asOwner = (fn: string, args = key) => run("Asking the contract", async () => ({ kind: "sent", fn, hash: await send(wallet!, engine, fn, args, setBusy) }));

  const isOwner = wallet !== null && wallet === d.accounts.dao;
  const s = state;
  return (
    <>
      <Section id="now" title="Right now" note={s && <p>Read from testnet at ledger {int(s.ledger)}. Refreshes every 20 seconds.{error && " The last refresh failed, so this may be old."}</p>}>
        {!s && !error && <p className="loading">Reading the pool from testnet…</p>}
        {!s && error && <div className="missing"><p><strong>Testnet can't be reached.</strong> The live state needs a connection, so nothing is shown here. The recorded run below works offline.</p><p className="mono">{error}</p><button onClick={() => void refresh()}>Try again</button></div>}
        {s && <Now s={s} />}
      </Section>

      <Section id="ask" title="Ask for the stop" note={<p>You don't need a wallet to ask. If the contract would say yes, a testnet wallet is needed to send it.</p>}>
        <div className="actions">
          <button className="primary" disabled={busy !== null} onClick={() => ask("trigger")}>Trigger the stop</button>
          {s?.open && <button disabled={busy !== null} onClick={() => ask("recover")}>Ask to close incident {s.open.id}</button>}
          {wallet
            ? <span>Wallet <span className="mono">{short(wallet)}</span> <button className="link" onClick={() => setWallet(null)}>Disconnect</button></span>
            : <button disabled={busy !== null} onClick={() => run("Opening the wallet list", async () => setWallet(await connect()))}>Connect a testnet wallet</button>}
        </div>
        <div aria-live="polite" className="answer">
          {busy && <p className="loading">{busy}…</p>}
          {!busy && result && <Answer r={result} s={s} />}
        </div>
      </Section>

      <Section id="owners" title="What only the owners can do" note={<p>These calls need the signature of the DAO account <span className="mono" title={d.accounts.dao}>{short(d.accounts.dao)}</span>.</p>}>
        <div className="actions">
          <button disabled={!isOwner || busy !== null || s?.mode === 0} onClick={() => asOwner("set_mode", [...key, u32(0)])}>Switch to Shadow</button>
          <button disabled={!isOwner || busy !== null || s?.mode === 1} onClick={() => asOwner("set_mode", [...key, u32(1)])}>Switch to Active</button>
          <button disabled={!isOwner || busy !== null || !s?.open} onClick={() => asOwner("resolve")}>Close an incident by hand</button>
        </div>
        <p className="muted">{isOwner ? "Your wallet is the DAO account." : "Locked for you, and for everyone else without that signature."} They can also change the policy, set the pool's status directly, change loan rules and take the admin role back.</p>
      </Section>
    </>
  );
}

function Now({ s }: { s: State }) {
  const usdc = (p: bigint) => `${price(Number(p) / 10 ** s.decimals)}`;
  const age = s.lastTs === null ? null : Math.max(0, Date.now() / 1000 - s.lastTs);
  const v = s.verdict, p = s.policy;
  return (
    <>
      <p className="status">{STATUS[s.status]?.[0] ?? `Unknown status ${s.status}`}<small>Blend status {s.status}, {STATUS[s.status]?.[1]}</small></p>
      <dl className="rows">
        <div><dt>The contract's view</dt><dd>{v ? <>{REASON[v.reason]}.{v.reason <= 2 && ` ${usdc(v.current)} against a median of ${usdc(v.median)}, ${pct(v.dev_bps)} apart.`}</> : "No policy is set."}</dd></div>
        {age !== null && <div><dt>Newest test price</dt><dd>{duration(age)} old.{p && age > Number(p.max_age) && ` The policy ignores prices older than ${duration(Number(p.max_age))}, so nothing can trip until we publish a new one.`}</dd></div>}
        {s.mode !== null && <div><dt>Mode</dt><dd>{s.mode === 1 ? "Active: a trigger stops new borrowing." : "Shadow: a trigger only writes a record."}</dd></div>}
        {p && <div><dt>Policy</dt><dd>
          Trips when a price is more than {pct(p.max_dev_bps)} from the median of the last {p.records} prices, with at least {p.min_history} to compare.
          {" "}{p.level === 2 ? "Stops new borrowing only." : "Stops borrowing and deposits."} Reopens after {count(p.normal_rounds, "normal price")} and at least {count(p.min_hold_ledgers, "ledger")}.
          {" "}{p.refs.length ? `${count(p.refs.length, "independent price")} checked.` : "No independent second price."}
          {tested && (tested.max_dev_bps !== p.max_dev_bps || tested.records !== p.records) && ` These are demo settings. The thresholds we tested on real prices are ${pct(tested.max_dev_bps)} and ${tested.records} prices.`}
        </dd></div>}
      </dl>
      <h3>Incidents</h3>
      {s.count === 0 ? <p>None recorded.</p> : (
        <Table stack label="Incidents on testnet">
          <thead><tr><th>No.</th><th>Opened (UTC)</th><th>Mode</th><th>Price</th><th>Normal price</th><th>Pool</th><th>Outcome</th></tr></thead>
          <tbody>{s.incidents.map((i) => (
            <tr key={i.id}><td className="lead"><span className="phone">Incident </span>{i.id}</td><td data-l="Opened (UTC)">{dateTime(Number(i.opened_ts))}</td><td data-l="Mode">{i.mode === 1 ? "Active" : "Shadow"}</td><td data-l="Price">{usdc(i.price)}</td><td data-l="Normal price">{usdc(i.baseline)}</td>
              <td data-l="Pool">{i.mode === 1 ? `status ${i.prev_status} to ${i.new_status}` : `untouched, would have been ${i.new_status}`}</td><td data-l="Outcome">{OUTCOME[i.outcome]}</td></tr>
          ))}</tbody>
        </Table>
      )}
      {s.count > SHOWN && <p className="muted">Newest {SHOWN} of {s.count}.</p>}
    </>
  );
}

function Answer({ r, s }: { r: Result; s: State | null }) {
  const box = (tone: string, title: string, body: ReactNode) => <div className={`answer-box ${tone}`}><h3>{title}</h3>{body}</div>;
  if (r.kind === "refused" && r.error.code === 3) return box("held", "Refused, as it should be", <>
    <p>The contract read the price feed itself and answered <code>{r.error.label}</code>. {s?.verdict && `${REASON[s.verdict.reason]}.`} It stored nothing and the pool didn't change.</p>
    <p>It gives everyone the same answer, including us. Asking doesn't stop the pool. An abnormal price on the feed does.</p>
  </>);
  if (r.kind === "refused") return box("held", "Refused", <p>{r.error.message} The contract answered <code>{r.error.label}</code> and stored nothing.</p>);
  if (r.kind === "ready") return box("late", "The contract would say yes", <p>{r.fn === "trigger" ? "The feed shows an abnormal price right now." : "Prices have been normal for long enough."} Nothing has been sent. Connect a testnet wallet and press the button again to send it.</p>);
  if (r.kind === "sent") return box("held", "Done", <p><code>{r.fn}</code> is on testnet: <Tx hash={r.hash} /></p>);
  return box("lost", "That didn't work", <p>{r.message}</p>);
}

function Recorded({ d }: { d: Deployment | null }) {
  const steps = d?.scenario?.steps;
  if (!steps?.length) return <Section id="recorded" title="Recorded run"><Missing file="deployments/testnet.json">No recorded run is saved.</Missing></Section>;
  const day = dateTime(Date.parse(steps[0].tx.closed_at) / 1000).split(",")[0];
  return (
    <Section id="recorded" title="The attack, run on testnet" note={<p>Recorded on {day}. Each row is a real transaction you can open. {count(steps.filter((s) => !s.tx.ok).length, "of them was", "of them were")} rejected on purpose.</p>}>
      <Table stack label="Recorded testnet run">
        <thead><tr><th>Time (UTC)</th><th>Step</th><th>Expected</th><th>What happened</th><th>Pool after</th><th>Transaction</th></tr></thead>
        <tbody>{steps.map((s) => (
          <tr key={s.tx.hash}>
            <td data-l="Time (UTC)" className="nowrap">{clock(Date.parse(s.tx.closed_at) / 1000)}</td><td className="lead">{s.step}</td><td data-l="Expected">{s.expected}</td>
            <td data-l="What happened"><div><span className={`tag ${s.tx.ok ? "" : "rejected"}`}>{s.tx.ok ? "Went through" : "Rejected"}</span> {s.observed}{s.tx.error && <small> ({s.tx.error})</small>}</div></td>
            <td data-l="Pool after">{s.pool_status.replaceAll("_", " ")}</td><td data-l="Transaction"><Tx hash={s.tx.hash} /></td>
          </tr>
        ))}</tbody>
      </Table>
    </Section>
  );
}
