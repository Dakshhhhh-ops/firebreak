import { type ReactNode, useEffect } from "react";
import doorJson from "../generated/door.json";
import story from "../generated/story.json";
import switchJson from "../generated/switch.json";
import v3Json from "../generated/v3.json";
import { useAttackLog, withDoor, without } from "../lib/attacklog";
import {
  asDoor,
  type AttackLog,
  type Count,
  type Door as Record_,
  openPool,
  type Recorded,
  type Step,
  sum,
  TAG,
  verdict,
  worstStory,
  HELD,
  NINE,
} from "../lib/door";
import { count, date, dateTime, int, usd, usdShort } from "../lib/format";
import { ContractLink, Section, Table, Tx } from "../ui";
import { LockNumbers } from "./AttackCount";
import { LoanPath } from "./LoanPath";
import { RealLoans } from "./RealLoans";

const REPO = "https://github.com/Dakshhhhh-ops/firebreak";
const door = asDoor(doorJson),
  worst = worstStory(v3Json);
const WITHOUT = "Without Firebreak",
  WITH = "With Firebreak";

export function Door({ arg }: { arg: string }) {
  useEffect(() => {
    document.getElementById(arg)?.scrollIntoView();
  }, [arg]);
  return (
    <div className="door">
      <header className="tool-head">
        <div className="tool-copy">
          <p className="kicker">The lock · Stellar testnet</p>
          <h1>This pool checks the price before it lends</h1>
          <p className="lede">
            To borrow, you leave something valuable with the pool, and its price decides how much you get. Our contract,
            the lock, asks three questions inside the loan itself. If one answer is no, no money moves. No bot has to
            run.
          </p>
          <p>
            <a className="button" href="#/rob">
              Try to steal from it
            </a>
          </p>
          <p className="fine">
            <b>Test network, fake money.</b> No outside firm has audited it, and no real pool uses it.
            {worst && story.new_lock && (
              <>
                {" "}
                The current lock would refuse{" "}
                <a href={`${REPO}/blob/main/eval/worst-price/README.md`}>
                  {story.new_lock.at_ceiling + story.new_lock.by_rule} of {story.new_lock.loans} real loans
                </a>
                . {HELD}
              </>
            )}
          </p>
        </div>
        <LoanPath />
      </header>
      <LockNumbers />
      <OpenPools story={switchJson} />
      <Limits loss={worst?.held} />
      {door?.run && (
        <>
          <Section id="first-lock" title="The earlier lock">
            <p>
              It asked if two price sources agree, and how much has left the pool this hour. It didn't look at the last
              20 prices. We tested it for longer than the current lock, and everything below comes from it, unless a
              number says otherwise.
            </p>
          </Section>
          <February d={door} run={door.run} />
        </>
      )}
      <Log />
      <RealLoans />
    </div>
  );
}

const lentIn = (run: Recorded, at: "open" | "door") => {
  const n = run.loans.reduce((n, l) => n + l[at].usd, 0);
  return n ? usd(n) : "nothing";
};
const day = (s: Step) => date(Date.parse(s.tx.closed_at) / 1000);

/** February's loans as recorded. One box for each pool, and each can stand alone. */
export function February({ d, run }: { d: Record_; run: Recorded }) {
  return (
    <Section
      id="february"
      title="February's three loans, on both pools"
      note={
        <>
          <p>
            In February 2026 an attacker took three loans like these from a real Blend pool, 1,000 times as large.{" "}
            <a href="#/">What happened</a>
          </p>
          <p>
            We repeated them on {day(run.jump)} on the test network, with Blend's own pool code. We set the wrong price
            ourselves: <Tx hash={run.jump.tx.hash} />
          </p>
        </>
      }
    >
      <p>
        <strong>Same price, same loans. No bot was running.</strong> This was the earlier lock.
      </p>
      <div className="pair pools">
        {(
          [
            ["open", WITHOUT],
            ["door", WITH],
          ] as const
        ).map(([at, name]) => (
          <div key={at} className={`answer-box ${run.loans.some((l) => l[at].usd > 0) ? "lost" : "held"}`}>
            <p>{name}</p>
            <h3>Lent {lentIn(run, at)}</h3>
            <p>
              {run.loans.filter((l) => l[at].usd > 0).length} of {count(run.loans.length, "loan")} went through
            </p>
            <ul>
              {run.loans.map((l, i) => (
                <li key={i}>
                  <span>{usd(d.loans[i].usd)}</span> <strong>{TAG[verdict(l[at].answer, l[at].usd)][0]}</strong>{" "}
                  <Tx hash={l[at].tx.hash} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="muted">
        Asking the pool with Firebreak directly, past the lock, fails too. All {run.loans.length} were{" "}
        {run.loans.every((l) => verdict(l.straight.answer, l.straight.usd) === "refused") ? "refused" : "not refused"}:{" "}
        {run.loans.map((l, i) => (
          <span key={i}>
            {i > 0 && ", "}
            <Tx hash={l.straight.tx.hash} />
          </span>
        ))}
      </p>
      <p className="muted">
        The wrong price was ${d.prices.bad}. The middle of the {d.policy.records} prices before it was $
        {d.prices.normal}, and the owners allow {d.policy.max_dev_bps / 100}% more or less. Before the jump the lock
        lent {usd(run.honest.usd)} at the normal price: <Tx hash={run.honest.tx.hash} />
      </p>
    </Section>
  );
}

const utc = (iso: string) => `${dateTime(Date.parse(iso) / 1000)} UTC`;

function Log() {
  const { s, offline } = useAttackLog();
  return s && <LogTable s={s} offline={offline} now={Date.now()} />;
}

/** Shorter than the labels in the file, which stand in the table below. */
const WAY: Record<string, string> = {
  one_loan: "One loan",
  three_loans: "Three loans at once",
  flash_loan: "Flash loan, never paid back",
  collateral_out: "Taking the security out",
  by_allowance: "Loan with an allowance",
};

export function LogTable({ s, offline, now }: { s: AttackLog; offline: boolean; now: number }) {
  const got = (c: ReturnType<typeof sum>) => (c.paid ? `${usd(c.usd)}, in ${count(c.paid, "attack")}` : "nothing");
  const cell = (c: Omit<Count, "last_tx">) => (
    <>
      <strong className={c.paid ? "bad" : "good"}>
        {int(c.paid)} of {int(c.attempts)}
      </strong>
      {c.other > 0 && <small> {int(c.other)} unclear</small>}
    </>
  );
  // One element, because on phones the cell is a grid.
  const last = (c: Count | null) =>
    c ? (
      <div>
        {cell(c)} {c.last_tx && <Tx hash={c.last_tx} />}
      </div>
    ) : (
      "not possible"
    );
  const money = (c: Omit<Count, "last_tx">) => (
    <td className={c.paid ? "bad" : "good"}>{usdShort(c.usd).replace("\u00a0", " ")}</td>
  );
  const before = (e: AttackLog) => (
    <p key={e.door}>
      Before that we attacked an earlier version of the lock {int(withDoor(e).attempts)} times, until{" "}
      {utc(e.last_round_at)}. It paid out {got(withDoor(e))}.
    </p>
  );
  const old = now - Date.parse(s.made_at) > 3_600_000,
    lost = s.honest.asked - s.honest.paid - s.honest.refused;
  return (
    <Section
      id="log"
      title="The attack log"
      note={
        <p>
          A program attacks two more test pools about every five minutes, equal except for the lock. Every attack is
          written down, whoever wins. We wrote <a href={`${REPO}/blob/main/docs/ATTACK-LOG.md`}>the rules</a> before the
          first round. <a href={`${REPO}/tree/attack-log`}>Every round</a> is public.
        </p>
      }
    >
      <div className="count">
        <p>
          <strong>
            We attacked the pool with Firebreak {int(withDoor(s).attempts)} times, in {s.ways.length} different ways,
            with no bot running. It paid out {got(withDoor(s))}.
          </strong>
        </p>
        <table className="duel">
          <thead>
            <tr>
              <th scope="col">Attacks that got money out</th>
              <th scope="col">{WITHOUT}</th>
              <th scope="col">{WITH}</th>
            </tr>
          </thead>
          <tbody>
            {s.ways.map((w) => (
              <tr key={w.way}>
                <th scope="row">{WAY[w.way] ?? w.label}</th>
                <td>{cell(w.open)}</td>
                <td>{cell(sum([w.straight, w.through_door]))}</td>
              </tr>
            ))}
            <tr className="got">
              <th scope="row">The pool paid out</th>
              {money(without(s))}
              {money(withDoor(s))}
            </tr>
            <tr>
              <th scope="row">Honest loans, normal price</th>
              <td className="muted">not asked</td>
              <td>
                <strong className={s.honest.paid < s.honest.asked ? "bad" : "good"}>
                  {int(s.honest.paid)} of {int(s.honest.asked)}
                </strong>{" "}
                lent{s.honest.refused > 0 && <small> {int(s.honest.refused)} refused</small>}
                {lost > 0 && <small> {int(lost)} without an answer from the network</small>}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <details>
        <summary>Past the lock and through it, with the last transactions</summary>
        <Table stack label="Attacks that got money out, by place">
          <thead>
            <tr>
              <th>Attack at the wrong price</th>
              <th>{WITHOUT}</th>
              <th>{WITH}, past the lock</th>
              <th>{WITH}, through the lock</th>
            </tr>
          </thead>
          <tbody>
            {s.ways.map((w) => (
              <tr key={w.way}>
                <td className="lead">{w.label[0].toUpperCase() + w.label.slice(1)}</td>
                <td data-l="Without">{last(w.open)}</td>
                <td data-l="With, past the lock">{last(w.straight)}</td>
                <td data-l="With, through it">{last(w.through_door)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
        <p>
          Where security was taken out, it was the attacker's own. It should have stayed in the pool for the debt.{" "}
          {s.honest.last_tx && (
            <>
              The last honest loan: <Tx hash={s.honest.last_tx} />.{" "}
            </>
          )}
          The pools: <ContractLink id={s.open_pool} /> without Firebreak, <ContractLink id={s.door_pool} /> with it.
        </p>
      </details>
      <p>
        {offline ? "The newest count can't be read right now. This one was made" : "Counted"} on {utc(s.made_at)}
        {!offline && old && ", more than an hour ago, so it is behind"}.
      </p>
      {s.earlier.filter((e) => withDoor(e).paid).map(before)}
      <details>
        <summary>How we counted</summary>
        <p>
          {int(s.rounds)} rounds since {utc(s.started_at)}, the last one on {utc(s.last_round_at)}. In{" "}
          {int(s.disturbed)} of them something got in the way, and they still count. {int(s.unfinished)} more never
          finished, and {int(s.not_landed)} attacks never reached the network in time.
        </p>
        {s.earlier.filter((e) => !withDoor(e).paid).map(before)}
      </details>
      <p>
        <strong>Not attacked here,</strong> because we know they get through or the lock doesn't cover them: a price
        pushed up slowly, two price sources that are wrong together, and liquidations. This is the earlier lock. The
        current lock meets that second attack when you <a href="#/rob">try it yourself</a>.
      </p>
    </Section>
  );
}

export function OpenPools({ story }: { story: unknown }) {
  const loan = openPool(story);
  if (!loan) return null;
  return (
    <Section
      id="open-pools"
      title="Pools that are already open"
      note={<p>Our own test pool, built like Fixed v2.1. Nobody at a real pool has agreed to it or asked for it.</p>}
    >
      <div className="pair">
        <div>
          <h3>What it does</h3>
          <p>
            The same lock, with a second small contract in between, for pools whose owners can only set the status:
            whether the pool lends. It checks every new loan.
          </p>
        </div>
        <div>
          <h3>What it can't do</h3>
          <p>
            People already in debt can still take collateral out at a false price. The hourly ceiling only slows that
            down.
          </p>
        </div>
      </div>
      <p>
        At the same wrong price, February's second loan got {usd(loan.paid.usd)} before the earlier lock was in{" "}
        <Tx hash={loan.paid.tx.hash} />, and nothing after <Tx hash={loan.refused.tx.hash} />.{" "}
        <a href={`${REPO}/blob/main/docs/DOOR.md#a-pool-whose-admin-can-only-set-the-status`}>How it works</a>.
      </p>
    </Section>
  );
}

function Limits({ loss }: { loss?: Step }) {
  const limits: [string, ReactNode][] = [
    [
      "It needs full control of the pool.",
      "The lock has to be the pool's admin. Where the owners can only set the pool's status, it needs a second contract and stops less. A pool can have the lock or our emergency stop, not both.",
    ],
    [
      "Apps have to borrow through our contract.",
      "Blend's own page and other apps can't borrow from such a pool until they do.",
    ],
    [
      "It needs a second price source.",
      "If that one goes silent, nobody can borrow, and people in debt have to pay everything back before they can take their security out.",
    ],
    [
      "Some wrong prices get through.",
      <>
        A price pushed up slowly, or two sources that keep lying together. {HELD} Then only a limit on what may leave in
        an hour is left.{" "}
        {loss && (
          <>
            We recorded that as well, with the false prices written faster: the current lock paid.{" "}
            <Tx hash={loss.tx.hash} /> {NINE}
          </>
        )}
      </>,
    ],
    [
      "A liquidation that fills and repays at once gets through.",
      "When a borrower's security looks too small, others may buy it at a discount. Liquidators who fill and repay in one request go through. A liquidator who keeps the debt goes through in a real crash, when every second source agrees, and only if the debt is still covered at the worst recent prices. A pushed price that one source contradicts is still refused.",
    ],
    [
      "After a real jump, people have to wait.",
      "Nobody in debt can borrow more or take security out until the new price counts as normal, about 50 minutes here. A liquidator who only fills goes on. And the current lock counts at the worst of the last 20 prices, so people can borrow less until the jump is no longer among them.",
    ],
    [
      "Somebody can block new loans for one to two hours.",
      "The hourly limit counts for the whole pool. Anybody with enough security can use it up on purpose, for little more than fees.",
    ],
  ];
  return (
    <Section
      id="limits"
      title="What it can't do, and what it costs"
      note={
        <p>
          The rest, with every number and test, is in <a href={`${REPO}/blob/main/docs/DOOR.md`}>docs/DOOR.md</a>.
        </p>
      }
    >
      <div className="folds">
        {limits.map(([t, text]) => (
          <details key={t}>
            <summary>{t}</summary>
            <p>{text}</p>
          </details>
        ))}
      </div>
    </Section>
  );
}
