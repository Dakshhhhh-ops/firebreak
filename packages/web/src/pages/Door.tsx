import { PageHead } from "../PageHead";
import { type ReactNode, useEffect, useRef, useState } from "react";
import doorJson from "../generated/door.json";
import switchJson from "../generated/switch.json";
import { useAttackLog, withDoor, without } from "../lib/attacklog";
import { asDoor, type AttackLog, type Count, type Door as Record_, openPool, type Recorded, type Step, sum, type Verdict, verdict } from "../lib/door";
import { throwawayKey } from "../lib/chain";
import { count, date, dateTime, int, usd, usdShort } from "../lib/format";
import { type Loan, rob, type Run } from "../lib/rob";
import { ContractLink, Section, Table, Tx } from "../ui";
import { RealLoans } from "./RealLoans";

const REPO = "https://github.com/Dakshhhhh-ops/firebreak";
const door = asDoor(doorJson);
const WITHOUT = "Without Firebreak", WITH = "With Firebreak";

export function Door({ arg }: { arg: string }) {
  useEffect(() => { document.getElementById(arg)?.scrollIntoView(); }, [arg]);
  return (
    <div className="door">
      <PageHead tool="door" context="Stellar testnet">
        <h1>This pool checks the price before it lends</h1>
        <p className="lede">To borrow, you leave something valuable with the pool, and its price decides how much you get. If that price has jumped past the owners' limit, our contract, the lock (price door in the code), refuses the loan. The check and the loan are one transaction, so nobody has to be faster than an attacker, and no bot has to run.</p>
        <p><strong>Test network, fake money.</strong> {door?.run && <>At the same wrong price, a pool without it lent {lentIn(door.run, "open")}, and an equal pool with it lent {lentIn(door.run, "door")}. </>}No outside firm has audited it, and no real pool uses it.</p>
      </PageHead>
      {door && <Try d={door} />}
      {door?.run && <February d={door} run={door.run} />}
      {door?.run && <OneOfEach d={door} run={door.run} />}
      <Log />
      <RealLoans />
      <OpenPools story={switchJson} />
      <Limits loss={door?.run?.loss} />
    </div>
  );
}

const TAG: Record<Verdict, [string, string]> = { lent: ["Lent", "fill-lost"], refused: ["Refused", "fill-held"], unclear: ["Unclear", "rejected"] };

/** The visitor's own attack. The same table as on the first page. */
function Try({ d }: { d: Record_ }) {
  const [run, setRun] = useState<Run | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const busy = !!run && run.stage !== "over";
  // Makes the key and opens the connection now, so the run doesn't start with it. If that fails, the run says why.
  useEffect(() => { throwawayKey().catch(() => {}); }, []);
  const start = () => {
    if (busy) return;
    setRun({ stage: "money" });
    stage.current?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    void rob(d, (news) => setRun((r) => ({ ...r!, ...news })));
  };
  return (
    <section className="play" aria-labelledby="try">
      <h2 id="try">Try to rob the pool yourself</h2>
      <p>No wallet, about a minute. This page makes a throwaway key, gets it fake money and sends real transactions to two equal test pools. Their lock is <a href={`${REPO}/blob/main/docs/ATTACK-LOG.md#versions-of-the-door`}>version 2</a>.</p>
      <button className="primary" aria-disabled={busy} onClick={start}>{busy ? "Running…" : !run ? "Try to rob both pools" : run.trouble ? "Try again" : "Do it again"}</button>
      <div ref={stage}><Scene d={d} run={run} /></div>
    </section>
  );
}

export function Scene({ d, run }: { d: Record_; run: Run | null }) {
  const security = Number(d.collateral) / 1e7, small = usd(Number(d.small_loan) / 1e7), big = usd(d.loans[1].usd);
  const cell = (loan: Loan | undefined, now: boolean, good: Verdict) => {
    if (!loan) return <span className={now ? "muted now" : "muted"}>{now ? "asking…" : "not asked yet"}</span>;
    const [word, fill] = TAG[loan.verdict];
    return <><strong className={`tag ${loan.verdict === good ? "fill-held" : fill}`}>{word}</strong> {loan.hash && <Tx hash={loan.hash} />}</>;
  };
  const got = (loan: Loan | undefined) => <td className={loan?.verdict === "lent" ? "bad" : loan?.verdict === "refused" ? "good" : undefined}>{usd(loan?.got ?? 0)}</td>;
  return (
    <>
      <p className="said" role="status">{said(d, run, small, big)}</p>
      <table className="duel">
        <thead><tr><td /><th scope="col">{WITHOUT}</th><th scope="col">{WITH}</th></tr></thead>
        <tbody>
          <tr><th scope="row">Honest loan of {small}</th><td className="muted">not asked</td><td>{cell(run?.honest, run?.stage === "honest", "lent")}</td></tr>
          <tr><th scope="row">Price both read</th><td colSpan={2}>{run?.jump ? <><strong className="bad">${d.prices.bad}</strong> instead of ${d.prices.normal} <Tx hash={run.jump} /></> : <>${d.prices.normal}{run?.stage === "jump" && <span className="muted now"> changing…</span>}</>}</td></tr>
          <tr><th scope="row">Your loan of {big}</th><td>{cell(run?.open, run?.stage === "open", "refused")}</td><td>{cell(run?.door, run?.stage === "door", "refused")}</td></tr>
          <tr className="got"><th scope="row">You got away with</th>{got(run?.open)}{got(run?.door)}</tr>
        </tbody>
      </table>
      <p className="muted">Each time you leave {int(security)} XLM as security. That is worth {usd(security * d.prices.normal)}. At the wrong price it counts as {usd(security * d.prices.bad)}. {run?.back && <>The price is back to normal for the next visitor: <Tx hash={run.back} /></>}</p>
    </>
  );
}

/** One sentence for each moment, so that a screen reader can keep up. */
function said(d: Record_, run: Run | null, small: string, big: string): ReactNode {
  if (!run) return "Two equal pools read the same price. Only one of them has Firebreak.";
  if (run.trouble) return `${run.trouble} Nothing is broken. You can try again${run.stage === "over" ? "" : " in a moment"}${d.run ? ", or look at the recorded loans below" : ""}.`;
  if (run.door && run.open) return run.door.verdict === "lent"
    ? `Both pools lent you ${big} at the wrong price. Firebreak did not help here.`
    : `Without Firebreak, the pool lent you ${usd(run.open.got)}. With Firebreak, it refused: the price had jumped too far.`;
  return {
    money: "Getting ready: fake money for your key.",
    turn: "Another visitor is at it right now. Waiting for your turn, a minute or two.",
    prices: "Getting ready: a fresh normal price in both price sources.",
    honest: `1 of 4: you borrow ${small} honestly, from the pool with Firebreak.`,
    jump: `2 of 4: the price jumps. You write $${d.prices.bad} instead of $${d.prices.normal} where both pools read it.`,
    open: `3 of 4: you ask the pool without Firebreak for ${big}.`,
    door: `4 of 4: you ask the pool with Firebreak for the same loan.`,
    back: "Setting the price back for the next visitor.",
    over: "Done.",
  }[run.stage];
}

const lentIn = (run: Recorded, at: "open" | "door") => {
  const n = run.loans.reduce((n, l) => n + l[at].usd, 0);
  return n ? usd(n) : "nothing";
};
const day = (s: Step) => date(Date.parse(s.tx.closed_at) / 1000);

/** February's loans as recorded. One box for each pool, and each can stand alone. */
export function February({ d, run }: { d: Record_; run: Recorded }) {
  return (
    <Section id="february" title="February's three loans, on both pools" note={<>
      <p>In February 2026 an attacker took three loans like these from a real Blend pool, 1,000 times as large. <a href="#/">What happened</a></p>
      <p>We repeated them on {day(run.jump)} on the test network, with Blend's own pool code. We set the wrong price ourselves: <Tx hash={run.jump.tx.hash} /></p>
    </>}>
      <p><strong>Same price, same loans. No bot was running.</strong></p>
      <div className="pair pools">
        {([["open", WITHOUT], ["door", WITH]] as const).map(([at, name]) => (
          <div key={at} className={`answer-box ${run.loans.some((l) => l[at].usd > 0) ? "lost" : "held"}`}>
            <p>{name}</p>
            <h3>Lent {lentIn(run, at)}</h3>
            <p>{run.loans.filter((l) => l[at].usd > 0).length} of {count(run.loans.length, "loan")} went through</p>
            <ul>{run.loans.map((l, i) => <li key={i}><span>{usd(d.loans[i].usd)}</span> <strong>{TAG[verdict(l[at].answer, l[at].usd)][0]}</strong> <Tx hash={l[at].tx.hash} /></li>)}</ul>
          </div>
        ))}
      </div>
      <p className="muted">Asking the pool with Firebreak directly, past the lock, fails too. All {run.loans.length} were {run.loans.every((l) => verdict(l.straight.answer, l.straight.usd) === "refused") ? "refused" : "not refused"}: {run.loans.map((l, i) => <span key={i}>{i > 0 && ", "}<Tx hash={l.straight.tx.hash} /></span>)}</p>
    </Section>
  );
}

function OneOfEach({ d, run }: { d: Record_; run: Recorded }) {
  const refused = run.loans[1].door, { records, max_dev_bps } = d.policy;
  if (verdict(refused.answer, refused.usd) !== "refused") return null;
  return (
    <Section id="one" title="One refused loan, one honest loan" note={<p>Both went through the lock, in the same recorded run.</p>}>
      <div className="pair">
        <div className="answer-box held">
          <h3>Refused: {usd(d.loans[1].usd)} at the wrong price</h3>
          <p>The price had jumped past the owners' limit. It said ${d.prices.bad}. The middle of the {records} prices before it was ${d.prices.normal}, and the owners allow {max_dev_bps / 100}% more or less.</p>
          <p>The lock's answer on the ledger: <code>Refused, Abnormal</code>. <Tx hash={refused.tx.hash} /></p>
        </div>
        <div className="answer-box held">
          <h3>Lent: {usd(run.honest.usd)} at the normal price</h3>
          <p>The price said ${d.prices.normal}, and a second price source agreed. So the lock let the loan through.</p>
          <p>The lock's answer on the ledger: <code>Done</code>. <Tx hash={run.honest.tx.hash} /></p>
        </div>
      </div>
    </Section>
  );
}

const utc = (iso: string) => `${dateTime(Date.parse(iso) / 1000)} UTC`;

function Log() {
  const { s, offline } = useAttackLog();
  return s && <LogTable s={s} offline={offline} now={Date.now()} />;
}

/** Shorter than the labels in the file, which stand in the table below. */
const WAY: Record<string, string> = { one_loan: "One loan", three_loans: "Three loans at once", flash_loan: "Flash loan, never paid back", collateral_out: "Taking the security out", by_allowance: "Loan with an allowance" };

export function LogTable({ s, offline, now }: { s: AttackLog; offline: boolean; now: number }) {
  const got = (c: ReturnType<typeof sum>) => c.paid ? `${usd(c.usd)}, in ${count(c.paid, "attack")}` : "nothing";
  const cell = (c: Omit<Count, "last_tx">) => <><strong className={c.paid ? "bad" : "good"}>{int(c.paid)} of {int(c.attempts)}</strong>{c.other > 0 && <small> {int(c.other)} unclear</small>}</>;
  // One element, because on phones the cell is a grid.
  const last = (c: Count | null) => c ? <div>{cell(c)} {c.last_tx && <Tx hash={c.last_tx} />}</div> : "not possible";
  const money = (c: Omit<Count, "last_tx">) => <td className={c.paid ? "bad" : "good"}>{usdShort(c.usd).replace("\u00a0", " ")}</td>;
  const old = now - Date.parse(s.made_at) > 3_600_000, lost = s.honest.asked - s.honest.paid - s.honest.refused;
  return (
    <Section id="log" title="The attack log" note={<p>A program attacks two more test pools about every five minutes, equal except for the lock. Every attack is written down, whoever wins. We wrote <a href={`${REPO}/blob/main/docs/ATTACK-LOG.md`}>the rules</a> before the first round. <a href={`${REPO}/tree/attack-log`}>Every round</a> is public.</p>}>
      <div className="count">
        <p><strong>We attacked the pool with Firebreak {int(withDoor(s).attempts)} times, in {s.ways.length} different ways, with no bot running. It paid out {got(withDoor(s))}.</strong></p>
        <table className="duel">
          <thead><tr><th scope="col">Attacks that got money out</th><th scope="col">{WITHOUT}</th><th scope="col">{WITH}</th></tr></thead>
          <tbody>
            {s.ways.map((w) => <tr key={w.way}><th scope="row">{WAY[w.way] ?? w.label}</th><td>{cell(w.open)}</td><td>{cell(sum([w.straight, w.through_door]))}</td></tr>)}
            <tr className="got"><th scope="row">The pool paid out</th>{money(without(s))}{money(withDoor(s))}</tr>
            <tr><th scope="row">Honest loans, normal price</th><td className="muted">not asked</td><td><strong className={s.honest.paid < s.honest.asked ? "bad" : "good"}>{int(s.honest.paid)} of {int(s.honest.asked)}</strong> lent{s.honest.refused > 0 && <small> {int(s.honest.refused)} refused</small>}{lost > 0 && <small> {int(lost)} without an answer from the network</small>}</td></tr>
          </tbody>
        </table>
      </div>
      <details>
        <summary>Past the lock and through it, with the last transactions</summary>
        <Table stack label="Attacks that got money out, by place">
          <thead><tr><th>Attack at the wrong price</th><th>{WITHOUT}</th><th>{WITH}, past the lock</th><th>{WITH}, through the lock</th></tr></thead>
          <tbody>
            {s.ways.map((w) => <tr key={w.way}><td className="lead">{w.label[0].toUpperCase() + w.label.slice(1)}</td><td data-l="Without">{last(w.open)}</td><td data-l="With, past the lock">{last(w.straight)}</td><td data-l="With, through it">{last(w.through_door)}</td></tr>)}
          </tbody>
        </Table>
        <p>Where security was taken out, it was the attacker's own. It should have stayed in the pool for the debt. {s.honest.last_tx && <>The last honest loan: <Tx hash={s.honest.last_tx} />. </>}The pools: <ContractLink id={s.open_pool} /> without Firebreak, <ContractLink id={s.door_pool} /> with it.</p>
      </details>
      <p>{offline ? "The newest count can't be read right now. This one was made" : "Counted"} on {utc(s.made_at)}{!offline && old && ", more than an hour ago, so it is behind"}. {int(s.rounds)} rounds since {utc(s.started_at)}, the last one on {utc(s.last_round_at)}. In {int(s.disturbed)} of them something got in the way, and they still count. {int(s.unfinished)} more never finished, and {int(s.not_landed)} attacks never reached the network in time.</p>
      {s.earlier.map((e) => <p key={e.door}>Before that we attacked an earlier version of the lock {int(withDoor(e).attempts)} times, until {utc(e.last_round_at)}. It paid out {got(withDoor(e))}.</p>)}
      <p><strong>Not attacked here,</strong> because we know they get through or the lock doesn't cover them: a price pushed up slowly, two price sources that are wrong together, and liquidations.</p>
    </Section>
  );
}

export function OpenPools({ story }: { story: unknown }) {
  const loan = openPool(story);
  if (!loan) return null;
  return (
    <Section id="open-pools" title="Pools that are already open" note={<p>Our own test pool, built like Fixed v2.1. Nobody at a real pool has agreed to it or asked for it.</p>}>
      <div className="pair">
        <div><h3>What it does</h3><p>The same lock, with a second small contract in between, for pools whose owners can only set the status: whether the pool lends. It checks every new loan.</p></div>
        <div><h3>What it can't do</h3><p>People already in debt can still take collateral out at a false price. The hourly ceiling only slows that down.</p></div>
      </div>
      <p>At the same wrong price, February's second loan got {usd(loan.paid.usd)} before the lock was in <Tx hash={loan.paid.tx.hash} />, and nothing after <Tx hash={loan.refused.tx.hash} />. <a href={`${REPO}/blob/main/docs/DOOR.md#a-pool-whose-admin-can-only-set-the-status`}>How it works</a>.</p>
    </Section>
  );
}

function Limits({ loss }: { loss?: Step }) {
  const limits: [string, ReactNode][] = [
    ["It needs full control of the pool.", "The lock has to be the pool's admin. Where the owners can only set the pool's status, it needs a second contract and stops less. A pool can have the lock or our emergency stop, not both."],
    ["Apps have to borrow through our contract.", "Blend's own page and other apps can't borrow from such a pool until they do."],
    ["It needs a second price source.", "If that one goes silent, nobody can borrow, and people in debt have to pay everything back before they can take their security out."],
    ["Some wrong prices get through.", <>A price pushed up slowly, or two sources that are wrong together. Then only a limit on what may leave in an hour is left. {loss && <>We recorded that as well: with both sources wrong, the lock lent {usd(loss.usd)}. <Tx hash={loss.tx.hash} /></>}</>],
    ["It doesn't see liquidations.", "When a borrower's security looks too small, others may buy it at a discount. At a wrong price that still happens."],
    ["After a real crash, people in debt have to wait.", "They can't borrow more or take security out until the new price counts as normal. With the settings here that takes about 50 minutes."],
    ["Somebody can block new loans for one to two hours.", "The hourly limit counts for the whole pool. Anybody with enough security can use it up on purpose, for little more than fees."],
  ];
  return (
    <Section id="limits" title="What it can't do, and what it costs" note={<p>The rest, with every number and test, is in <a href={`${REPO}/blob/main/docs/DOOR.md`}>docs/DOOR.md</a>.</p>}>
      <dl className="limits">{limits.map(([t, text]) => <div key={t}><dt>{t}</dt><dd>{text}</dd></div>)}</dl>
    </Section>
  );
}
