import { PageHead } from "../PageHead";
import { useState } from "react";
import censusJson from "../generated/census.json";
import demandJson from "../generated/demand.json";
import deploymentJson from "../generated/deployment.json";
import doorJson from "../generated/door.json";
import incidentJson from "../generated/incident.json";
import replayJson from "../generated/replay.json";
import resultsJson from "../generated/results.json";
import story from "../generated/story.json";
import {
  type Census,
  type CensusPool,
  type Deployment,
  type Incident,
  HAND_CHECK,
  handChecked,
  type Replay,
  type Results,
  STATUS,
} from "../lib/data";
import { asDoor } from "../lib/door";
import { clock, count, date, duration, int, price, usd, usdShort } from "../lib/format";
import { isConcentrated, RECORDED, sharesLine } from "../lib/holders";
import { INSTALL, moneyLine, why } from "../lib/install";
import { oneOnOne } from "../lib/race";
import { type Borrow, borrowsOf, outcome, segments, type Start } from "../lib/replay";
import { ContractLink, Key, Missing, Section, Split, Table, Tx } from "../ui";
import { Attack } from "./Attack";
import { ForwardTest } from "./ForwardTest";

const replay = replayJson as unknown as Replay | null;
const incident = incidentJson as Incident | null;
const census = censusJson as unknown as Census | null;
const results = resultsJson as unknown as Results | null;
const deployment = deploymentJson as unknown as Deployment | null;
const door = asDoor(doorJson);
const demand = demandJson as {
  file: string;
  pools: number;
  since: string;
  stops: number;
  admin: number;
  rule: number;
} | null;

/** How long the loans took, and how long after the last one borrowing stopped. */
function february(replay: Replay, { stopped_ts }: Incident) {
  const loans = borrowsOf(replay),
    last = loans[loans.length - 1].ts;
  return `It took ${count(loans.length, "loan")} in ${last - loans[0].ts} seconds. New borrowing stopped ${duration(stopped_ts - last)} after the last one.`;
}

export function Home({ arg }: { arg: string }) {
  return (
    <>
      <PageHead tool="replay" context="Recorded testnet">
        <h1>One attack, two lending pools. One paid, one refused.</h1>
        <p className="lede">
          {replay && incident
            ? `On ${date(incident.ts)} one false price took about ${usdShort(replay.borrowed_usd_without_firebreak)} out of YieldBlox, a lending pool on the Stellar network. ${february(replay, incident)}`
            : "On 22 February 2026 a false price let an attacker borrow from YieldBlox, a lending pool on the Stellar network."}{" "}
          Five days later the lenders were paid back,{" "}
          <a href="https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/WHO-NEEDS-IT.md#how-february-ended">
            from outside the pool
          </a>
          .
        </p>
        <p className="lede">
          With Firebreak, a pool's owners decide in advance how far a price may jump. The pool can check that inside
          every loan. A pool that is already open, with owners who can only set its status, needs a second small
          contract for it, and <a href="#/door/open-pools">it stops less there</a>. Or it installs our emergency stop,
          which anyone can pull when a price jumps.
        </p>
      </PageHead>
      {door?.run ? (
        <Attack d={door} run={door.run} auto={arg === "play"} />
      ) : (
        <Missing file="deployments/testnet-door.json">The recorded attack on two pools is not there.</Missing>
      )}
      {replay ? (
        <Simulator replay={replay} />
      ) : (
        <Missing file="eval/replay-yieldblox.json">The replay of the attack has not been produced yet.</Missing>
      )}
      <WhoCanUse />
      <Section
        id="how"
        title="How the emergency stop works"
        note={
          <p>
            The check inside every loan is <a href="#/door">on its own page</a>.
          </p>
        }
      >
        <ol className="steps">
          <li>
            <strong>The owners write the policy.</strong> They choose how far a price may jump, and how strict the stop
            is. It starts in Shadow mode, where it only keeps a record.
          </li>
          <li>
            <strong>Anyone asks for a check.</strong> The contract reads the raw price feed and compares the newest
            price with the median (the middle value) of the prices before it. If nothing is wrong, it refuses.
          </li>
          <li>
            <strong>New borrowing stops.</strong> Depositors can still withdraw and borrowers can still repay. Nothing
            reopens by itself. Anyone can reopen the pool after six normal prices and about 30 minutes. Firebreak can
            only lift a stop it made itself.
          </li>
        </ol>
        <p>
          The owners here are often a <dfn>DAO</dfn>: a group that decides by voting on-chain. Firebreak gives it no new
          powers and gives nobody else a key. <a href="#/live">Try it on the live test pool</a> or{" "}
          <a href="#/limits">read what it can't do</a>.
        </p>
      </Section>
      <Speed />
      <Measured />
      <Pools />
    </>
  );
}

const TICK = 120;
const MAX_DELAY: Record<Start, number> = { first_bad_round: 600, accepted_round: 300 };

function Simulator({ replay }: { replay: Replay }) {
  const [start, setStart] = useState<Start>("accepted_round");
  const [delay, setDelay] = useState(60);
  const borrows = borrowsOf(replay);
  const firstBad = replay.starts.first_bad_round.ts,
    accepted = replay.starts.accepted_round.ts;
  const t0 = replay.starts[start].ts,
    stop = t0 + delay;
  const o = outcome(borrows, stop);
  const blocked = o.blocked.filter(Boolean).length;

  const from = firstBad - 180,
    to = accepted + 315;
  const x = (ts: number) => (100 * (ts - from)) / (to - from);
  const rounds = replay.without_firebreak.filter((s) => s.kind === "round");
  const lane = (key: "ustry_feed" | "ustry_pool") =>
    segments(
      rounds.map((r) => ({ ts: r.ts, price: r.detail[key] ?? null })),
      from,
      to,
    );
  const ticks = [];
  for (let t = Math.ceil(from / TICK) * TICK; t < to; t += TICK) ticks.push(t);
  const since = start === "first_bad_round" ? "the first bad price" : "the pool accepted it";

  return (
    <section className="sim" aria-labelledby="slider">
      <h2 id="slider">How fast would a stop have had to be in February?</h2>
      <p>
        {incident &&
          `Someone spent ${incident.cost_usdc.toFixed(2)} USDC to push the price of USTRY, a rarely traded token, from $${incident.price_before.toFixed(2)} to $${incident.price.toFixed(2)}. `}
        YieldBlox believed it and lent against the tokens at that price. Move the slider to see which loans a stop would
        have blocked.
      </p>
      <fieldset className="choice">
        <legend>Count the seconds from</legend>
        <label>
          <input
            type="radio"
            name="start"
            checked={start === "first_bad_round"}
            onChange={() => setStart("first_bad_round")}
          />
          the first bad price, {clock(firstBad)}
        </label>
        <label>
          <input
            type="radio"
            name="start"
            checked={start === "accepted_round"}
            onChange={() => {
              setStart("accepted_round");
              setDelay(Math.min(delay, MAX_DELAY.accepted_round));
            }}
          />
          the bad price the pool accepted, {clock(accepted)}
        </label>
      </fieldset>

      <div className="verdict">
        <p className="delay">
          <output htmlFor="delay">{delay} s</output>
          <span>after {since}, someone triggers the stop</span>
        </p>
        <p className="money">
          <strong>{usd(o.blockedUsd)}</strong>
          <span>
            {blocked === 0
              ? "blocked. Every borrow goes through"
              : `not lent out. ${blocked} of ${borrows.length} borrows blocked`}
          </span>
        </p>
      </div>

      <div className="timeline">
        <Lane label="What the price feed says one USTRY is worth" x={x} parts={lane("ustry_feed")} />
        <Lane label="What the pool believes" x={x} parts={lane("ustry_pool")} />
        <p className="lane-label">New borrowing</p>
        <div className="lane borrow-lane">
          <span className="seg open" style={{ left: 0, width: `${x(stop)}%` }}>
            open
          </span>
          <span className="seg stopped" style={{ left: `${x(stop)}%`, right: 0 }}>
            {x(stop) < 88 && "stopped"}
          </span>
          {borrows.map((b, i) => (
            <span
              key={b.tx}
              className={`dot ${o.blocked[i] ? "held" : "lost"}`}
              style={{ left: `${x(b.ts)}%` }}
              aria-hidden="true"
            >
              {i + 1}
            </span>
          ))}
        </div>
        <span className="cursor" style={{ left: `${x(stop)}%` }} />
        <input
          id="delay"
          type="range"
          min={0}
          max={MAX_DELAY[start]}
          value={delay}
          onChange={(e) => setDelay(Number(e.target.value))}
          aria-label={`Seconds after ${since}`}
          aria-valuetext={`${delay} seconds, ${clock(stop)}. ${blocked} of ${borrows.length} borrows blocked, ${usd(o.blockedUsd)}`}
          style={{ left: `calc(${x(t0)}% - 14px)`, width: `calc(${(100 * MAX_DELAY[start]) / (to - from)}% + 28px)` }}
        />
        <div className="ticks" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} style={{ left: `${x(t)}%` }}>
              {clock(t).slice(0, 5)}
            </span>
          ))}
        </div>
      </div>

      <div className="money-bar">
        <Split
          label="Money the attacker asked for"
          parts={[
            { name: "went out", value: o.throughUsd, tone: "lost" },
            { name: "blocked", value: o.blockedUsd, tone: "held" },
          ]}
        />
        <Key
          items={[
            ["lost", `Went out: ${usd(o.throughUsd)}`],
            ["held", `Blocked: ${usd(o.blockedUsd)}`],
          ]}
        />
      </div>
      <BorrowTable borrows={borrows} blocked={o.blocked} t0={t0} />
      <div className="note wide">
        <p>
          <strong>This is a reconstruction.</strong> It assumes the attacker keeps the same timing, order and amounts
          whatever Firebreak does. A real attacker could react, and a prepared one can be as fast as the stop. A stop in
          the same second as a borrow counts as too late. Dollar values use the pool's own prices at the time. Times are
          UTC.
        </p>
        <details>
          <summary>What is real and what was rebuilt</summary>
          <dl>
            <dt>Real</dt>
            <dd>{replay.notes.real}</dd>
            <dt>Rebuilt</dt>
            <dd>{replay.notes.reconstructed}</dd>
            <dt>Assumed</dt>
            <dd>{replay.notes.assumed}</dd>
          </dl>
          <p>
            The two pools run the real Blend contract offline. Run it yourself:{" "}
            <code>cargo run --release -p firebreak-replay-lab</code>
          </p>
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
          return (
            <span
              key={p.from}
              className={`seg ${tone}`}
              style={{ left: `${x(p.from)}%`, width: `calc(${width}% - 2px)` }}
            >
              {width > 8 && (p.price === null ? "refused, no price" : `$${price(+p.price.toFixed(2))}`)}
            </span>
          );
        })}
      </div>
    </>
  );
}

const BorrowTable = ({ borrows, blocked, t0 }: { borrows: Borrow[]; blocked: boolean[]; t0: number }) => (
  <ol className="borrows">
    {borrows.map((b, i) => (
      <li key={b.tx} className={blocked[i] ? "held" : "lost"}>
        <span className={`dot ${blocked[i] ? "held" : "lost"}`} aria-hidden="true">
          {i + 1}
        </span>
        <span className="amount">
          {int(b.amount)} {b.asset}
          <small>{usd(b.usd)}</small>
        </span>
        <span className="when">
          {clock(b.ts)}
          <small>{b.ts - t0} s after the start point</small>
        </span>
        <strong className="state">{blocked[i] ? "Blocked" : "Went out"}</strong>
        <Tx hash={b.tx} net="public" />
      </li>
    ))}
  </ol>
);

/** Seconds from the bad price to the bot's trigger in each recorded testnet run. */
const botRuns = deployment?.scenario?.bot?.map((b) => b.response_seconds) ?? [];

function Speed() {
  const best = Math.min(...botRuns),
    worst = Math.max(...botRuns),
    atBest = botRuns.filter((n) => n === best).length;
  const gov = census?.pools.find((p) => p.governor);
  return (
    <Section
      id="speed"
      title="How fast is realistic?"
      note="Stellar closes a ledger about every five seconds and shuffles the transactions in it. So nothing guarantees that a trigger lands before a loan in the same ledger."
    >
      <dl className="facts">
        {botRuns.length > 0 && (
          <>
            <dt>{best === worst ? duration(best) : `${best} to ${duration(worst)}`}</dt>
            <dd>
              Our bot on testnet, from the bad price to its trigger, in {botRuns.length} recorded runs: {duration(best)}{" "}
              in {atBest} of them{best !== worst && `, and up to ${duration(worst)} in the rest`}.
              {botRuns[0] === worst &&
                best !== worst &&
                deployment?.scenario?.bot?.[0].bot_reported_seconds == null &&
                " The slowest was the first run, where the bad price was there before the bot started looking."}{" "}
              These are test runs, not a promise.
            </dd>
          </>
        )}
        {incident && replay && (
          <>
            <dt>{duration(incident.stopped_ts - replay.starts.accepted_round.ts)}</dt>
            <dd>
              What happened in February, from the accepted price until borrowing stopped. A 4-of-7 account asked to take
              its deposit out of the pool's insurance fund. A built-in Blend rule then let anyone switch borrowing off.
            </dd>
          </>
        )}
        {gov?.governor && (
          <>
            <dt>{duration(gov.governor.approx_hours * 3600)}</dt>
            <dd>
              The pool owners' own route: a vote and its waiting periods add up to{" "}
              {int(gov.governor.emergency_delay_ledgers)} ledgers.
            </dd>
          </>
        )}
      </dl>
      <p>
        <strong>Fast is not enough against a prepared attacker.</strong>{" "}
        {oneOnOne && `With one trigger against one attack on testnet, ${oneOnOne}. `}A price check inside the pool holds
        for one round, and Firebreak uses that round to stop borrowing.{" "}
        <a href="#/evidence/prepared">See the race on the evidence page</a>.
      </p>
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
    <Section
      id="results"
      title="What the tests found"
      note={
        <p>
          Real prices from {date(results.holdout.first_ts)} on, which we did not use to set the rule. All of it is on
          the <a href="#/evidence">evidence page</a>.
        </p>
      }
    >
      <dl className="facts">
        {handChecked(own) ? (
          <>
            <dt>{own.freezes} stops</dt>
            <dd>
              in ten months on the {own.assets} YieldBlox assets we tested: {HAND_CHECK}.
            </dd>
          </>
        ) : (
          <>
            <dt>{own.freezes_without_known_incident} stops</dt>
            <dd>without a known attack on the {own.assets} YieldBlox assets we tested.</dd>
          </>
        )}
        <dt>{other.freezes_without_known_incident} false alarms</dt>
        <dd>
          on the {other.assets} other assets of the same price feed. That is too many: the rule doesn't suit most rarely
          traded assets.
        </dd>
        <dt>
          {failed} of {rows.length} attacks
        </dt>
        <dd>
          mostly get through or are caught too late when the price is pushed to only {size} times normal. These are
          made-up attack patterns laid over real prices.
        </dd>
      </dl>
      <ForwardTest />
    </Section>
  );
}

/** Pools on Blend's own code that have left setup, with and without an insurance fund. */
const running = census?.pools.filter((p) => p.status !== 6) ?? [];
const opened = running.filter((p) => p.backstop_data.tokens > 0),
  empty = running.filter((p) => p.backstop_data.tokens === 0);
const bySize = [...opened].sort((a, b) => (b.money?.supplied_usd ?? 0) - (a.money?.supplied_usd ?? 0));
const canInstall = (c: CensusPool["can_install"]) => opened.filter((p) => p.can_install === c).length;

function WhoCanUse() {
  if (!census) return null;
  const lending = opened.filter((p) => p.status <= 1);
  const lend = story.needs?.pools.filter((p) => p.lends) ?? [],
    own = story.needs?.picks.filter((p) => p.code === "Blend v2").length;
  return (
    <Section
      id="who"
      title="Who could use the emergency stop"
      note={
        <>
          <p>
            Read from Stellar mainnet on {date(Date.parse(census.generated_at) / 1000)}, ledger{" "}
            {int(census.latest_ledger)}. Dollar values use each pool's own price source.
          </p>
          <p>
            "Could" means the signatures on-chain allow it. None of these pools uses Firebreak, and their owners have
            not endorsed it.
          </p>
        </>
      }
    >
      {demand && story.needs && (
        <p>
          <strong>
            On {date(Date.parse(story.needs.read_at) / 1000)} we found {demand.pools} opened pools on Blend and its
            forks. {lend.length} of them lent: {lend.map((p) => p.name).join(" and ")}.
          </strong>{" "}
          We tested the stop only for Blend's own code, which {own} of them run.
        </p>
      )}
      <p>
        <strong>
          Of the {opened.length} of those that have an insurance fund, {canInstall("yes")} could install it
          {canInstall("no") > 0 && ` and ${canInstall("no")} can't`}.
        </strong>{" "}
        So could a new pool, before it opens.
      </p>
      {demand && (
        <p>
          <strong>Pools do stop new loans.</strong> On the {demand.pools} pools it happened {demand.stops} times since{" "}
          {date(Date.parse(demand.since) / 1000)}: {demand.admin} times by a pool's admin, {demand.rule} times by
          Blend's own rule, which looks at the pool's insurance fund and not at prices.{" "}
          <a href={`https://github.com/Dakshhhhh-ops/firebreak/blob/main/${demand.file}`}>
            Every change, with its transaction
          </a>
          .
        </p>
      )}
      {lending.map(
        (p) =>
          p.money && (
            <p key={p.id}>
              When we looked, borrowing was on in{" "}
              {lending.length === 1 ? `only one of these ${opened.length}` : "this one"}: {p.name}.{" "}
              {moneyLine(p.money, false)} {isConcentrated(p.id) && `${sharesLine(RECORDED)} `}
              {why(p)}
            </p>
          ),
      )}
      <Table stack label="Size of each opened pool and whether it could install Firebreak">
        <thead>
          <tr>
            <th>Pool</th>
            <th>Supplied</th>
            <th>Borrowed</th>
            <th>Held</th>
            <th>Borrowing</th>
            <th>Install the stop</th>
          </tr>
        </thead>
        <tbody>
          {bySize.map((p) => (
            <tr key={p.id}>
              <td className="lead">
                <a href={`#/check/${p.id}`}>{p.name}</a>
              </td>
              {(["supplied_usd", "borrowed_usd", "held_usd"] as const).map((k, i) => (
                <td key={k} data-l={["Supplied", "Borrowed", "Held"][i]}>
                  {p.money ? (
                    <div>
                      {usd(p.money[k])}
                      {p.money.not_priced.length > 0 && (
                        <small> plus {count(p.money.not_priced.length, "asset")} not priced</small>
                      )}
                    </div>
                  ) : (
                    "Not read"
                  )}
                </td>
              ))}
              <td data-l="Borrowing">{p.status <= 1 ? "On" : "Off"}</td>
              <td data-l="Install the stop">
                <strong>{INSTALL[p.can_install]}</strong>
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      <p>
        <a className="button" href="#/check">
          Check a pool
        </a>
      </p>
    </Section>
  );
}

function Pools() {
  if (!census)
    return (
      <Section id="pools" title="Blend pools today">
        <Missing file="packages/census/snapshots">There is no snapshot of mainnet pools.</Missing>
      </Section>
    );
  const pools = opened;
  const setup = census.pools.length - running.length;
  const stuck = pools.filter((p) => !p.backstop_data.threshold_met);
  return (
    <Section id="pools" title="Each pool in detail">
      <p>
        Installing the emergency stop would not reopen a pool. Where borrowing is off, the use is that when it comes
        back, it comes back with a stop.
      </p>
      <details>
        <summary>Status, insurance fund and reason for each of the {pools.length} pools</summary>
        <p>
          Read from Stellar mainnet on {date(Date.parse(census.generated_at) / 1000)}, ledger{" "}
          {int(census.latest_ledger)} (<code>{census.file}</code>). A pool's <dfn>backstop</dfn> is its insurance fund.
          Blend limits which status a pool may have by how much of the fund is waiting to be withdrawn. On Ice stops new
          borrowing. Frozen also stops deposits.
        </p>
        <Table stack label="Blend pools on mainnet">
          <thead>
            <tr>
              <th>Pool</th>
              <th>When we looked</th>
              <th>Blend would accept now</th>
              <th>Install Firebreak</th>
              <th>Why</th>
            </tr>
          </thead>
          <tbody>
            {pools.map((p) => (
              <tr key={p.id}>
                <td className="lead">
                  {p.name}{" "}
                  <small className="nowrap">
                    <ContractLink id={p.id} net="public" />
                  </small>
                </td>
                <td data-l="When we looked">
                  <div>
                    {STATUS[p.status][0]} <small>({STATUS[p.status][1]})</small>
                  </div>
                </td>
                <td data-l="Blend would accept">{p.status_allowed_now.join(", ").replace("On-Ice", "On Ice")}</td>
                <td data-l="Install Firebreak">
                  <strong>{INSTALL[p.can_install]}</strong>
                </td>
                <td data-l="Why">{why(p)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
        <p>
          For pools run by an account, "could" means the keys listed on-chain carry enough weight to sign. It doesn't
          show that anyone still has those keys.
        </p>
        {stuck.length > 0 && (
          <p>
            Blend would not accept Active for {stuck.length} of the {pools.length} for now.
          </p>
        )}
        <p className="muted">
          {setup > 0 && `We also found ${count(setup, "pool")} still in setup, which never opened. `}
          {empty.map(
            (p) =>
              `${p.name} has left setup, but its backstop is empty and it is ${STATUS[p.status][1]}, so we left it out here. ${why(p)} `,
          )}
          {!census.list_complete && "This list may be incomplete: Blend has no list of all its pools."}
        </p>
      </details>
    </Section>
  );
}
