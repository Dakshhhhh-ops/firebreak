import { PageHead } from "../PageHead";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import deploymentJson from "../generated/deployment.json";
import { addr, connect, Refused, send, simulate, u32 } from "../lib/chain";
import thresholdsJson from "../generated/thresholds.json";
import { know } from "../lib/errors";
import { type Deployment, STATUS, type Thresholds } from "../lib/data";
import { clock, count, dateTime, duration, int, pct, price, short } from "../lib/format";
import { readState, SHOWN, type State } from "../lib/pool";
import { ContractLink, Missing, Section, Table, Tx } from "../ui";
import { asTwins } from "../lib/twins";
import { LiveNumbers } from "./ForwardTest";
import { Evidence } from "./EvidenceCheck";
import { Sandbox } from "./Sandbox";
import { Twins } from "./Twins";

const deployment = deploymentJson as unknown as Deployment | null;
for (const c of [deployment?.contracts, deployment?.sandbox?.contracts]) {
  if (c?.policy_engine) know("engine", c.policy_engine.id);
  if (c?.pool) know("pool", c.pool.id);
  if (c) know("token", ...Object.entries(c).flatMap(([name, x]) => (name.startsWith("token_") ? [x.id] : [])));
}
const tested = (thresholdsJson as unknown as Thresholds | null)?.policy;

const REASON = [
  "The price is normal",
  "The price is too far from its recent median",
  "Independent prices disagree with the feed",
  "The newest price is too old to count as evidence",
  "There is too little price history to judge",
  "The feed has no price",
  "The feed returned bad data",
  "The policy needs a second price and there is no fresh one, so nothing can trip",
];
/** From this reason on the contract could not judge the price. Newer engines answer trigger with error 12 then, older ones with 3. */
const UNJUDGED = 3;
const reason = (n: number) => REASON[n] ?? `The contract gave reason ${n}, which this page doesn't know`;
const OUTCOME = ["Open", "Closed: prices recovered", "Closed by the owners", "Replaced by an Active incident"];

export function Live() {
  const d = deployment,
    c = d?.contracts;
  const [wallet, setWallet] = useState<string | null>(null);
  const twins = asTwins(d?.twins);
  return (
    <>
      <PageHead tool="live" context="Stellar testnet">
        <h1>Attack a test pool, then pull the emergency stop yourself</h1>
        <LiveNumbers />
        <p className="lede">
          These are lending pools on Stellar's test network with our emergency stop as admin. They run the same Blend
          contract code as the real pools. The tokens are worth nothing, the prices are invented, and the owners' vote
          is replaced by one ordinary account. You need no wallet.
        </p>
      </PageHead>
      {d?.sandbox && <Sandbox box={d.sandbox} wallet={wallet} setWallet={setWallet} />}
      {twins && <Twins t={twins} />}
      <Recorded d={d} />
      {d && c?.pool && c.policy_engine && c.guardian && c.token_ustry ? (
        <Pool
          d={d}
          pool={c.pool.id}
          engine={c.policy_engine.id}
          asset={c.token_ustry.id}
          wallet={wallet}
          setWallet={setWallet}
        />
      ) : (
        <Missing file="deployments/testnet.json">The testnet contracts are not listed.</Missing>
      )}
      {c && (
        <Section
          id="contracts"
          title="Contracts"
          note={
            <p>
              From <code>deployments/testnet.json</code>
            </p>
          }
        >
          <Table label="Deployed contracts">
            <thead>
              <tr>
                <th>Contract</th>
                <th>Address</th>
                <th>What it is</th>
              </tr>
            </thead>
            <tbody>
              {["pool", "guardian", "policy_engine", "test_feed"]
                .filter((k) => c[k])
                .map((k) => (
                  <tr key={k}>
                    <td>{k === "guardian" ? "emergency stop" : k.replace("_", " ")}</td>
                    <td>
                      <ContractLink id={c[k].id} />
                    </td>
                    <td>{c[k].note ?? "Reads the evidence and keeps the policy and the incidents."}</td>
                  </tr>
                ))}
            </tbody>
          </Table>
        </Section>
      )}
    </>
  );
}

type Result =
  | { kind: "refused"; error: Refused }
  | { kind: "sent"; hash: string; fn: string }
  | { kind: "ready"; fn: string }
  | { kind: "failed"; message: string };

function Pool({
  d,
  pool,
  engine,
  asset,
  wallet,
  setWallet,
}: {
  d: Deployment;
  pool: string;
  engine: string;
  asset: string;
  wallet: string | null;
  setWallet: (w: string | null) => void;
}) {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(null);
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
      setResult(
        e instanceof Refused
          ? { kind: "refused", error: e }
          : { kind: "failed", message: (e as Error)?.message ?? "The wallet window was closed." },
      );
    }
    setBusy(null);
    void refresh();
  }
  const key = [addr(pool), addr(asset)];
  /** Anyone's call: ask first without sending, and send only if the contract would accept. */
  const ask = (fn: "trigger" | "recover") =>
    run("Asking the contract", async () => {
      await simulate(engine, fn, key);
      if (!wallet) return { kind: "ready", fn };
      return { kind: "sent", fn, hash: await send(wallet, engine, fn, key, setBusy) };
    });
  const asOwner = (fn: string, args = key) =>
    run("Asking the contract", async () => ({
      kind: "sent",
      fn,
      hash: await send(wallet!, engine, fn, args, setBusy),
    }));

  const isOwner = wallet !== null && wallet === d.accounts.dao;
  const s = state;
  return (
    <>
      <Section
        id="now"
        title="The main test pool now"
        note={
          s && (
            <p>
              Read from testnet at ledger {int(s.ledger)}. Refreshes every 20 seconds.
              {error && " The last refresh failed, so this may be old."}
            </p>
          )
        }
      >
        {!s && !error && <p className="loading">Reading the pool from testnet…</p>}
        {!s && error && (
          <div className="missing">
            <p>
              <strong>Testnet can't be reached.</strong> The live state needs a connection, so nothing is shown here.
              The recorded run on this page works offline.
            </p>
            <p className="mono">{error}</p>
            <button onClick={() => void refresh()}>Try again</button>
          </div>
        )}
        {s && <Now s={s} engine={engine} />}
      </Section>

      <Section
        id="ask"
        title="Ask for the stop"
        note={
          <p>You don't need a wallet to ask. If the contract would say yes, a testnet wallet is needed to send it.</p>
        }
      >
        <div className="actions">
          <button className="primary" disabled={busy !== null} onClick={() => ask("trigger")}>
            Trigger the stop
          </button>
          {s?.open && (
            <button disabled={busy !== null} onClick={() => ask("recover")}>
              Ask to close incident {s.open.id}
            </button>
          )}
          {wallet ? (
            <span>
              Wallet <span className="mono">{short(wallet)}</span>{" "}
              <button className="link" onClick={() => setWallet(null)}>
                Disconnect
              </button>
            </span>
          ) : (
            <button
              disabled={busy !== null}
              onClick={() => run("Opening the wallet list", async () => setWallet(await connect()))}
            >
              Connect a testnet wallet
            </button>
          )}
        </div>
        <div aria-live="polite" className="answer">
          {busy && <p className="loading">{busy}…</p>}
          {!busy && result && <Answer r={result} s={s} />}
        </div>
      </Section>

      <Section
        id="owners"
        title="What only the owners can do"
        note={
          <p>
            These calls need the signature of the DAO account{" "}
            <span className="mono" title={d.accounts.dao}>
              {short(d.accounts.dao)}
            </span>
            .
          </p>
        }
      >
        <div className="actions">
          <button
            disabled={!isOwner || busy !== null || s?.mode === 0}
            onClick={() => asOwner("set_mode", [...key, u32(0)])}
          >
            Switch to Shadow
          </button>
          <button
            disabled={!isOwner || busy !== null || s?.mode === 1}
            onClick={() => asOwner("set_mode", [...key, u32(1)])}
          >
            Switch to Active
          </button>
          <button disabled={!isOwner || busy !== null || !s?.open} onClick={() => asOwner("resolve")}>
            Close an incident by hand
          </button>
        </div>
        <p className="muted">
          {isOwner
            ? "Your wallet is the DAO account."
            : "Locked for you, and for everyone else without that signature."}{" "}
          They can also change the policy, set the pool's status directly, change loan rules and take the admin role
          back.
        </p>
      </Section>
    </>
  );
}

const age = (s: State) => (s.lastTs === null ? null : Math.max(0, Date.now() / 1000 - s.lastTs));
const isStale = (s: State) => !!s.policy && (age(s) ?? Infinity) > Number(s.policy.max_age);

function Now({ s, engine }: { s: State; engine: string }) {
  const usdc = (p: bigint) => `${price(Number(p) / 10 ** s.decimals)}`;
  const old = age(s);
  const v = s.verdict,
    p = s.policy;
  return (
    <>
      <p className="status">
        {STATUS[s.status]?.[0] ?? `Unknown status ${s.status}`}
        <small>
          Blend status {s.status}, {STATUS[s.status]?.[1]}
        </small>
      </p>
      <dl className="rows">
        <div>
          <dt>The contract's view</dt>
          <dd>
            {v ? (
              <>
                {reason(v.reason)}.
                {v.reason < UNJUDGED &&
                  ` ${usdc(v.current)} against a median of ${usdc(v.median)}, ${pct(v.dev_bps)} apart.`}
              </>
            ) : (
              "No policy is set."
            )}
          </dd>
        </div>
        {old !== null && (
          <div>
            <dt>Newest test price</dt>
            <dd>
              {duration(old)} old.
              {p &&
                isStale(s) &&
                ` The policy ignores prices older than ${duration(Number(p.max_age))}, so nothing can trip until we publish a new one.`}
            </dd>
          </div>
        )}
        {s.mode !== null && (
          <div>
            <dt>Mode</dt>
            <dd>
              {s.mode === 1 ? "Active: a trigger stops new borrowing." : "Shadow: a trigger only writes a record."}
            </dd>
          </div>
        )}
        {p && (
          <div>
            <dt>Policy</dt>
            <dd>
              Trips when a price is more than {pct(p.max_dev_bps)} from the median of the last {p.records} prices, with
              at least {p.min_history} to compare.{" "}
              {p.level === 2 ? "Stops new borrowing only." : "Stops borrowing and deposits."} Reopens after{" "}
              {count(p.normal_rounds, "normal price")} and at least {count(p.min_hold_ledgers, "ledger")}.{" "}
              {p.refs.length ? `${count(p.refs.length, "independent price")} checked.` : "No independent second price."}
              {tested &&
                (tested.max_dev_bps !== p.max_dev_bps || tested.records !== p.records) &&
                ` These are demo settings. The thresholds we tested on real prices are ${pct(tested.max_dev_bps)} and ${tested.records} prices.`}
            </dd>
          </div>
        )}
      </dl>
      <h3>Incidents</h3>
      {s.count === 0 ? (
        <p>None recorded.</p>
      ) : (
        <Table stack label="Incidents on testnet">
          <thead>
            <tr>
              <th>No.</th>
              <th>Opened (UTC)</th>
              <th>Mode</th>
              <th>Price</th>
              <th>Normal price</th>
              <th>Pool</th>
              <th>Outcome</th>
            </tr>
          </thead>
          <tbody>
            {s.incidents.map((i) => (
              <tr key={i.id}>
                <td className="lead">
                  <span className="phone">Incident </span>
                  {i.id}
                </td>
                <td data-l="Opened (UTC)">{dateTime(Number(i.opened_ts))}</td>
                <td data-l="Mode">{i.mode === 1 ? "Active" : "Shadow"}</td>
                <td data-l="Price">{usdc(i.price)}</td>
                <td data-l="Normal price">{usdc(i.baseline)}</td>
                <td data-l="Pool">
                  {i.mode === 1
                    ? `status ${i.prev_status} to ${i.new_status}`
                    : `untouched, would have been ${i.new_status}`}
                </td>
                <td data-l="Outcome">
                  {i.outcome === 0 && i.dao_only ? "Open: only the owners can close it" : OUTCOME[i.outcome]}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <Evidence engine={engine} incidents={s.incidents} />
      {s.count > SHOWN && (
        <p className="muted">
          Newest {SHOWN} of {s.count}.
        </p>
      )}
    </>
  );
}

function Answer({ r, s }: { r: Result; s: State | null }) {
  const box = (tone: string, title: string, body: ReactNode) => (
    <div className={`answer-box ${tone}`}>
      <h3>{title}</h3>
      {body}
    </div>
  );
  const why = s?.verdict?.reason ?? 0;
  if (r.kind === "refused" && (r.error.code === 12 || (r.error.code === 3 && why >= UNJUDGED)))
    return box(
      "late",
      "Refused: it can't judge the price now",
      <>
        <p>
          The contract read the price feed itself and answered <code>{r.error.label}</code>.{" "}
          {why >= UNJUDGED ? `${reason(why)}.` : r.error.message} It stored nothing and the pool didn't change.
        </p>
        <p>
          That is not the same as a normal price. Until it can judge again, nothing can stop this pool. The visitors'
          pool above needs no fresh price from us.
        </p>
      </>,
    );
  if (r.kind === "refused" && r.error.code === 3)
    return box(
      "held",
      "Refused, as it should be",
      <>
        <p>
          The contract read the price feed itself and answered <code>{r.error.label}</code>.{" "}
          {s?.verdict && `${reason(s.verdict.reason)}.`} It stored nothing and the pool didn't change.
        </p>
        <p>
          It gives everyone the same answer, including us. Asking doesn't stop the pool. An abnormal price on the feed
          does.
        </p>
      </>,
    );
  if (r.kind === "refused")
    return box(
      "held",
      "Refused",
      <p>
        {r.error.message} The contract answered <code>{r.error.label}</code> and stored nothing.
      </p>,
    );
  if (r.kind === "ready")
    return box(
      "late",
      "The contract would say yes",
      <p>
        {r.fn === "trigger"
          ? "The feed shows an abnormal price right now."
          : "Prices have been normal for long enough."}{" "}
        Nothing has been sent. Connect a testnet wallet and press the button again to send it.
      </p>,
    );
  if (r.kind === "sent")
    return box(
      "held",
      "Done",
      <p>
        <code>{r.fn}</code> is on testnet: <Tx hash={r.hash} />
      </p>,
    );
  return box("lost", "That didn't work", <p>{r.message}</p>);
}

function Recorded({ d }: { d: Deployment | null }) {
  const steps = d?.scenario?.steps;
  if (!steps?.length)
    return (
      <Section id="recorded" title="Recorded run">
        <Missing file="deployments/testnet.json">No recorded run is saved.</Missing>
      </Section>
    );
  const day = dateTime(Date.parse(steps[0].tx.closed_at) / 1000).split(",")[0];
  return (
    <Section
      id="recorded"
      title="The attack, run on testnet"
      note={
        <p>
          Recorded on {day}. Each row is a real transaction you can open.{" "}
          {count(steps.filter((s) => !s.tx.ok).length, "of them was", "of them were")} rejected on purpose. The large
          loan was only sent after the stop, so this was not a race.
        </p>
      }
    >
      <Table stack label="Recorded testnet run">
        <thead>
          <tr>
            <th>Time (UTC)</th>
            <th>Step</th>
            <th>Expected</th>
            <th>What happened</th>
            <th>Pool after</th>
            <th>Transaction</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((s) => (
            <tr key={s.tx.hash}>
              <td data-l="Time (UTC)" className="nowrap">
                {clock(Date.parse(s.tx.closed_at) / 1000)}
              </td>
              <td className="lead">{s.step}</td>
              <td data-l="Expected">{s.expected}</td>
              <td data-l="What happened">
                <div>
                  <span className={`tag ${s.tx.ok ? "" : "rejected"}`}>{s.tx.ok ? "Went through" : "Rejected"}</span>{" "}
                  {s.observed}
                  {s.tx.error && <small> ({s.tx.error})</small>}
                </div>
              </td>
              <td data-l="Pool after">{s.pool_status.replaceAll("_", " ")}</td>
              <td data-l="Transaction">
                <Tx hash={s.tx.hash} />
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Section>
  );
}
