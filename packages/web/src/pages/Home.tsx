import { useState } from "react";
import censusJson from "../generated/census.json";
import deploymentJson from "../generated/deployment.json";
import incidentJson from "../generated/incident.json";
import replayJson from "../generated/replay.json";
import resultsJson from "../generated/results.json";
import { type Census, type CensusPool, type Deployment, type Incident, HAND_CHECK, handChecked, type Replay, type Results, STATUS } from "../lib/data";
import { clock, count, date, duration, int, price, usd, usdShort } from "../lib/format";
import { type Borrow, borrowsOf, outcome, segments, type Start } from "../lib/replay";
import { ContractLink, Key, Missing, Section, Split, Table, Tx } from "../ui";

const replay = replayJson as unknown as Replay | null;
const incident = incidentJson as Incident | null;
const census = censusJson as unknown as Census | null;
const results = resultsJson as unknown as Results | null;
const deployment = deploymentJson as unknown as Deployment | null;

export function Home() {
  return (
    <>
      <header className="page-head home">
        <h1>An emergency brake a Blend pool can install from day one</h1>
        <p className="lede">
          Blend is a lending protocol on Stellar. Firebreak is for teams and DAOs that run a Blend v2 pool, or are about to open one, and still control
          its admin: an account key, a multisig (several keys that sign together) or a governor (a contract that acts on votes).
        </p>
        <p className="lede">
          The pool's owners write down in advance what counts as an emergency. After that, anyone can ask for the stop. The contract checks the evidence
          itself, and then stops new borrowing. It is not a way to reopen a frozen pool: that stays the owners' decision, under Blend's own rules.
        </p>
      </header>
      <Pools />
      <header className="page-head home incident">
        <h2>One bad price cost a lending pool {replay ? usdShort(replay.borrowed_usd_without_firebreak) : "millions"}. How fast would a stop have had to be?</h2>
        <p className="lede">
          {incident
            ? `On ${date(incident.ts)} someone spent ${incident.cost_usdc.toFixed(2)} USDC to push the price of USTRY, a rarely traded token, from ${incident.price_before.toFixed(2)} to ${incident.price.toFixed(2)}. `
            : "In February 2026 one small trade pushed up the price of USTRY, a rarely traded token. "}
          YieldBlox, a Blend pool, believed it and lent against the tokens at that price.
        </p>
        <p className="lede">Move the slider to see what a stop would have saved. It can't take back a loan that lands before the trigger.</p>
      </header>
      {replay ? <Simulator replay={replay} /> : <Missing file="eval/replay-yieldblox.json">The replay of the attack has not been produced yet.</Missing>}
      <Speed />
      <Measured />
      <Section id="how" title="How it works">
        <ol className="steps">
          <li><strong>The owners write the policy.</strong> They choose how far a price may jump, and how strict the stop is. It starts in Shadow mode, where it only keeps a record.</li>
          <li><strong>Anyone asks for a check.</strong> The contract reads the raw price feed and compares the newest price with the median (the middle value) of the prices before it. If nothing is wrong, it refuses.</li>
          <li><strong>New borrowing stops.</strong> Depositors can still withdraw and borrowers can still repay. When prices have been normal for long enough, anyone can ask Firebreak to lift the stop it made. It can't lift any other.</li>
        </ol>
        <p>The owners here are often a <dfn>DAO</dfn>: a group that decides by voting on-chain. Firebreak gives it no new powers and gives nobody else a key. <a href="#/live">Try it on the live test pool</a> or <a href="#/limits">read what it can't do</a>.</p>
      </Section>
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

/** The result of the tests in three lines. The evidence page has the rest. */
function Measured() {
  if (!results) return null;
  const { pool_assets: own, other_assets: other, attacks } = results;
  const size = Math.min(...attacks.matrix.map((m) => m.multiple));
  const rows = attacks.matrix.filter((m) => m.multiple === size);
  const failed = rows.filter((m) => m.missed + m.tripped_later > m.runs / 2).length;
  return (
    <Section id="results" title="What the tests found" note={<p>Real prices from {date(results.holdout.first_ts)} on, which we did not use to set the rule. All of it is on the <a href="#/evidence">evidence page</a>.</p>}>
      <dl className="facts">
        {handChecked(own)
          ? <><dt>{own.freezes} stops</dt><dd>in ten months on the {own.assets} YieldBlox assets we tested: {HAND_CHECK}.</dd></>
          : <><dt>{own.freezes_without_known_incident} stops</dt><dd>without a known attack on the {own.assets} YieldBlox assets we tested.</dd></>}
        <dt>{other.freezes_without_known_incident} false alarms</dt><dd>on the {other.assets} other assets of the same price feed. That is too many: the rule doesn't suit most rarely traded assets.</dd>
        <dt>{failed} of {rows.length} attacks</dt><dd>mostly get through or are caught too late when the price is pushed to only {size} times normal. These are made-up attack patterns laid over real prices.</dd>
      </dl>
    </Section>
  );
}

/** Why the admin can or can't hand the pool over, in plain words. The census's own text is in the details below the table. */
function why(p: CensusPool): string {
  if (p.account?.locked) return "The admin key is locked. No key can sign for it, so the admin can never change.";
  if (p.governor) return `By a vote. With its waiting periods that takes about ${int(p.governor.approx_hours)} hours.`;
  if (p.account?.can_sign) return "With its admin keys, if someone still holds them.";
  if (p.can_install === "no") return "The admin is a contract with no function to hand the pool over, and it can't be upgraded.";
  return "The admin is a contract. We didn't check whether it can hand the pool over.";
}
const INSTALL = { yes: "Could", no: "Can't", unclear: "Unclear" };

function Pools() {
  if (!census) return <Section id="pools" title="Blend pools today"><Missing file="packages/census/snapshots">There is no snapshot of mainnet pools.</Missing></Section>;
  const running = census.pools.filter((p) => p.status !== 6);
  // A pool nobody has insured can have left setup without ever lending, so it gets a line of its own.
  const pools = running.filter((p) => p.backstop_data.tokens > 0), empty = running.filter((p) => p.backstop_data.tokens === 0);
  const setup = census.pools.length - running.length;
  const by = (c: CensusPool["can_install"]) => pools.filter((p) => p.can_install === c).length;
  const stuck = pools.filter((p) => !p.backstop_data.threshold_met);
  const lp = census.backstops.find((b) => b.id === stuck[0]?.backstop)?.lp;
  const sameBackstop = stuck.every((p) => p.backstop === stuck[0].backstop);
  return (
    <Section id="pools" title="Which Blend pools could install it" note={<>
      <p>Read from Stellar mainnet on {date(Date.parse(census.generated_at) / 1000)}, ledger {int(census.latest_ledger)}.</p>
      <p>A pool's <dfn>backstop</dfn> is its insurance fund. Blend limits which status a pool may have by how much of the fund is waiting to be withdrawn.</p>
      <p>On Ice stops new borrowing. Frozen also stops deposits.</p>
    </>}>
      <p>No mainnet pool uses Firebreak. Of these {pools.length}, {by("yes")} could install it and {by("no")} never can. Installing it would not reopen a pool.</p>
      <Table stack label="Blend pools on mainnet">
        <thead><tr><th>Pool</th><th>When we looked</th><th>Backstop waiting to leave</th><th>Blend would accept now</th><th>Install Firebreak</th><th>Why</th></tr></thead>
        <tbody>{pools.map((p) => (
          <tr key={p.id}>
            <td className="lead">{p.name} <small className="nowrap"><ContractLink id={p.id} net="public" /></small></td>
            <td data-l="When we looked"><div>{STATUS[p.status][0]} <small>({STATUS[p.status][1]})</small></div></td>
            <td data-l="Backstop leaving">{p.backstop_q4w_pct.toFixed(1)}%</td>
            <td data-l="Blend would accept">{p.status_allowed_now.join(", ").replace("On-Ice", "On Ice")}</td>
            <td data-l="Install Firebreak"><strong>{INSTALL[p.can_install]}</strong></td>
            <td data-l="Why">{why(p)}</td>
          </tr>
        ))}</tbody>
      </Table>
      <p>For pools run by an account, "could" means the keys listed on-chain carry enough weight to sign. It doesn't show that anyone still has those keys.</p>
      {stuck.length > 0 && lp && sameBackstop && <p>{stuck.length} of the {pools.length} can't go back to Active at all for now. They share an older backstop, and the token it holds is backed by only {lp.blnd.toFixed(1)} BLND (Blend's own token) and {lp.usdc.toFixed(3)} USDC, far below what Blend asks for.</p>}
      <p className="muted">
        {setup > 0 && `We also found ${count(setup, "pool")} still in setup, which never opened. `}
        {empty.map((p) => `${p.name} has left setup, but its backstop is empty and it is ${STATUS[p.status][1]}, so we don't count it as opened. ${why(p)} `)}
        {!census.list_complete && "This list may be incomplete: Blend has no list of all its pools."}
      </p>
      <details>
        <summary>The exact reasons in the census</summary>
        <dl className="limits">{[...pools, ...empty].map((p) => <div key={p.id}><dt>{p.name}</dt><dd>{p.can_install_reason}</dd></div>)}</dl>
        <p>From <code>{census.file}</code></p>
      </details>
    </Section>
  );
}
