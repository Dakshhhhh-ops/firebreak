import { useState } from "react";
import censusJson from "../generated/census.json";
import deploymentJson from "../generated/deployment.json";
import incidentJson from "../generated/incident.json";
import replayJson from "../generated/replay.json";
import type { Census, Deployment, Incident, Replay } from "../lib/data";
import { clock, count, date, duration, int, price, usd, usdShort } from "../lib/format";
import { type Borrow, borrowsOf, outcome, segments, type Start } from "../lib/replay";
import { ContractLink, Key, Missing, Section, Split, Tx } from "../ui";

const replay = replayJson as unknown as Replay | null;
const incident = incidentJson as Incident | null;
const census = censusJson as unknown as Census | null;
const deployment = deploymentJson as unknown as Deployment | null;

export function Home() {
  return (
    <>
      <header className="page-head home">
        <h1>One bad price cost a lending pool {replay ? usdShort(replay.borrowed_usd_without_firebreak) : "millions"}. How fast would a stop have had to be?</h1>
        <p className="lede">
          {incident
            ? `On ${date(incident.ts)} someone spent ${incident.cost_usdc.toFixed(2)} USDC to push the price of USTRY, a rarely traded token, from ${incident.price_before.toFixed(2)} to ${incident.price.toFixed(2)}. `
            : "In February 2026 one small trade pushed up the price of USTRY, a rarely traded token. "}
          YieldBlox, a lending pool on Stellar, believed it and lent against the tokens at that price.
        </p>
        <p className="lede">
          Firebreak lets a pool's owners write down in advance what counts as an emergency. After that, anyone can ask for the stop. The contract checks
          the evidence itself, and all it can do is stop new borrowing.
        </p>
      </header>
      {replay ? <Simulator replay={replay} /> : <Missing file="eval/replay-yieldblox.json">The replay of the attack has not been produced yet.</Missing>}
      <Speed />
      <Section id="how" title="How it works">
        <ol className="steps">
          <li><strong>The owners write the policy.</strong> They choose how far a price may jump, and how strict the stop is. It starts in Shadow mode, where it only keeps a record.</li>
          <li><strong>Anyone asks for a check.</strong> The contract reads the raw price feed and compares the newest price with the median (the middle value) of the prices before it. If nothing is wrong, it refuses.</li>
          <li><strong>New borrowing stops.</strong> Depositors can still withdraw and borrowers can still repay. When prices have been normal for long enough, anyone can ask for the pool to be reopened.</li>
        </ol>
        <p>The owners here are a <dfn>DAO</dfn>: a group that decides by voting on-chain. Firebreak gives it no new powers and gives nobody else a key. <a href="#/live">Try it on the live test pool</a> or <a href="#/limits">read what it can't do</a>.</p>
      </Section>
      <Exposed />
    </>
  );
}

const TICK = 120;
const MAX_DELAY: Record<Start, number> = { first_bad_round: 600, accepted_round: 300 };

function Simulator({ replay }: { replay: Replay }) {
  const [start, setStart] = useState<Start>("accepted_round");
  const [delay, setDelay] = useState(60);
  const borrows = borrowsOf(replay);
  const firstBad = replay.starts.first_bad_round.ts, accepted = replay.starts.accepted_round.ts;
  const t0 = replay.starts[start].ts, stop = t0 + delay;
  const o = outcome(borrows, stop);
  const blocked = o.blocked.filter(Boolean).length;

  const from = firstBad - 180, to = accepted + 315;
  const x = (ts: number) => (100 * (ts - from)) / (to - from);
  const rounds = replay.without_firebreak.filter((s) => s.kind === "round");
  const lane = (key: "ustry_feed" | "ustry_pool") => segments(rounds.map((r) => ({ ts: r.ts, price: r.detail[key] ?? null })), from, to);
  const ticks = [];
  for (let t = Math.ceil(from / TICK) * TICK; t < to; t += TICK) ticks.push(t);
  const since = start === "first_bad_round" ? "the first bad price" : "the pool accepted it";

  return (
    <section className="sim" aria-label="Replay with a response-time slider">
      <fieldset className="choice">
        <legend>Count the seconds from</legend>
        <label><input type="radio" name="start" checked={start === "first_bad_round"} onChange={() => setStart("first_bad_round")} />the first bad price, {clock(firstBad)}</label>
        <label><input type="radio" name="start" checked={start === "accepted_round"} onChange={() => { setStart("accepted_round"); setDelay(Math.min(delay, MAX_DELAY.accepted_round)); }} />the bad price the pool accepted, {clock(accepted)}</label>
      </fieldset>

      <div className="verdict">
        <p className="delay"><output htmlFor="delay">{delay} s</output><span>after {since}, someone triggers the stop</span></p>
        <p className="money"><strong>{usd(o.blockedUsd)}</strong><span>{blocked === 0 ? "blocked. Every borrow goes through" : `not lent out. ${blocked} of ${borrows.length} borrows blocked`}</span></p>
      </div>

      <div className="timeline">
        <Lane label="What the price feed says one USTRY is worth" x={x} parts={lane("ustry_feed")} />
        <Lane label="What the pool believes" x={x} parts={lane("ustry_pool")} />
        <p className="lane-label">New borrowing</p>
        <div className="lane borrow-lane">
          <span className="seg open" style={{ left: 0, width: `${x(stop)}%` }}>open</span>
          <span className="seg stopped" style={{ left: `${x(stop)}%`, right: 0 }}>{x(stop) < 88 && "stopped"}</span>
          {borrows.map((b, i) => <span key={b.tx} className={`dot ${o.blocked[i] ? "held" : "lost"}`} style={{ left: `${x(b.ts)}%` }} aria-hidden="true">{i + 1}</span>)}
        </div>
        <span className="cursor" style={{ left: `${x(stop)}%` }} />
        <input
          id="delay" type="range" min={0} max={MAX_DELAY[start]} value={delay} onChange={(e) => setDelay(Number(e.target.value))}
          aria-label={`Seconds after ${since}`}
          aria-valuetext={`${delay} seconds, ${clock(stop)}. ${blocked} of ${borrows.length} borrows blocked, ${usd(o.blockedUsd)}`}
          style={{ left: `calc(${x(t0)}% - 14px)`, width: `calc(${(100 * MAX_DELAY[start]) / (to - from)}% + 28px)` }}
        />
        <div className="ticks" aria-hidden="true">{ticks.map((t) => <span key={t} style={{ left: `${x(t)}%` }}>{clock(t).slice(0, 5)}</span>)}</div>
      </div>

      <div className="money-bar">
        <Split label="Money the attacker asked for" parts={[{ name: "went out", value: o.throughUsd, tone: "lost" }, { name: "blocked", value: o.blockedUsd, tone: "held" }]} />
        <Key items={[["lost", `Went out: ${usd(o.throughUsd)}`], ["held", `Blocked: ${usd(o.blockedUsd)}`]]} />
      </div>
      <BorrowTable borrows={borrows} blocked={o.blocked} t0={t0} />
      <div className="note wide">
        <p>
          <strong>This is a reconstruction.</strong> It assumes the attacker keeps the same timing, order and amounts whatever Firebreak does. A real attacker
          could react. A stop in the same second as a borrow counts as too late. Dollar values use the pool's own prices at the time. Times are UTC.
        </p>
        <details>
          <summary>What is real and what was rebuilt</summary>
          <dl>
            <dt>Real</dt><dd>{replay.notes.real}</dd>
            <dt>Rebuilt</dt><dd>{replay.notes.reconstructed}</dd>
            <dt>Assumed</dt><dd>{replay.notes.assumed}</dd>
          </dl>
          <p>The two pools run the real Blend contract offline. Run it yourself: <code>cargo run --release -p firebreak-replay-lab</code></p>
        </details>
      </div>
    </section>
  );
}

function Lane({ label, parts, x }: { label: string; parts: ReturnType<typeof segments>; x: (ts: number) => number }) {
  return (
    <>
      <p className="lane-label">{label}</p>
      <div className="lane">
        {parts.map((p) => {
          const width = x(p.to) - x(p.from);
          // USTRY normally trades near 1. A hundredfold price is the manipulated one.
          const tone = p.price === null ? "none" : p.price > 10 ? "bad" : "good";
          return <span key={p.from} className={`seg ${tone}`} style={{ left: `${x(p.from)}%`, width: `calc(${width}% - 2px)` }}>{width > 8 && (p.price === null ? "refused, no price" : price(+p.price.toFixed(2)))}</span>;
        })}
      </div>
    </>
  );
}

const BorrowTable = ({ borrows, blocked, t0 }: { borrows: Borrow[]; blocked: boolean[]; t0: number }) => (
  <ol className="borrows">
    {borrows.map((b, i) => (
      <li key={b.tx} className={blocked[i] ? "held" : "lost"}>
        <span className={`dot ${blocked[i] ? "held" : "lost"}`} aria-hidden="true">{i + 1}</span>
        <span className="amount">{int(b.amount)} {b.asset}<small>{usd(b.usd)}</small></span>
        <span className="when">{clock(b.ts)}<small>{b.ts - t0} s after the start point</small></span>
        <strong className="state">{blocked[i] ? "Blocked" : "Went out"}</strong>
        <Tx hash={b.tx} net="public" />
      </li>
    ))}
  </ol>
);

/** Seconds between the bad price and the outsider's trigger in the recorded testnet run. */
function recordedResponse(): number | null {
  const steps = deployment?.scenario?.steps ?? [];
  const at = (s: string) => steps.find((x) => x.step.startsWith(s) && x.tx.ok)?.tx.closed_at;
  const bad = at("Bad price"), trigger = at("Trigger in Shadow");
  return bad && trigger ? (Date.parse(trigger) - Date.parse(bad)) / 1000 : null;
}

function Speed() {
  const testnet = recordedResponse();
  const gov = census?.pools.find((p) => p.governor);
  return (
    <Section id="speed" title="How fast is realistic?" note="Nothing guarantees that a trigger lands before a borrow in the same ledger. Stellar closes a ledger about every five seconds.">
      <dl className="facts">
        {testnet !== null && <><dt>{duration(testnet)}</dt><dd>Our recorded testnet run, from the bad price to an outsider's trigger. It was a script that knew the price was coming, so read it as the best case.</dd></>}
        {incident && replay && <><dt>{duration(incident.stopped_ts - replay.starts.accepted_round.ts)}</dt><dd>What happened in February, from the accepted price until borrowing stopped. A built-in rule about the pool's insurance fund stopped it. The pool's owners had not acted.</dd></>}
        {gov?.governor && <><dt>{duration(gov.governor.approx_hours * 3600)}</dt><dd>The pool owners' own route: a vote and its waiting periods add up to {int(gov.governor.emergency_delay_ledgers)} ledgers.</dd></>}
      </dl>
    </Section>
  );
}

function Exposed() {
  return (
    <Section id="exposed" title="Who is exposed today" note={census && <p>Read from Stellar mainnet on {date(Date.parse(census.generated_at) / 1000)}, ledger {int(census.latest_ledger)}. Source: <code>{census.file}</code></p>}>
      {!census ? <Missing file="packages/census/snapshots">There is no snapshot of mainnet pools.</Missing> : (
        <>
          <p>We checked who could stop each known Blend pool in an emergency. (Blend is the lending protocol YieldBlox runs on.) No mainnet pool uses Firebreak.</p>
          <div className="pools">
            {census.pools.map((p) => (
              <article key={p.id}>
                <h3>{p.name} <ContractLink id={p.id} net="public" /></h3>
                {p.account?.locked ? (
                  <p><strong>Nobody can step in.</strong> The admin account has no working key left, so the pool's settings are permanent. It can't adopt Firebreak either.</p>
                ) : p.governor ? (
                  <p><strong>About {duration(p.governor.approx_hours * 3600)} to act.</strong> The admin is a voting contract: {int(p.governor.vote_delay)} ledgers before the vote, {int(p.governor.vote_period)} to vote, {int(p.governor.timelock)} of waiting after. It could adopt Firebreak with a vote.</p>
                ) : <p><strong>Admin type: {p.admin_type}.</strong></p>}
                <p className="muted">{[2, 3].includes(p.status) ? "Borrowing was already off when we looked" : "Borrowing status"} (Blend status {p.status}, {p.status_name.replaceAll("_", " ")}). {p.backstop_q4w_pct.toFixed(0)}% of its insurance fund is waiting to be withdrawn.</p>
              </article>
            ))}
          </div>
          <p className="muted">{count(census.pools.length, "pool")} is not the whole market. We checked the pools Blend lists itself, plus ones we knew of. Pools launched by others are not counted.</p>
        </>
      )}
    </Section>
  );
}
