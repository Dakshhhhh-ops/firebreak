// The public log of real mainnet loans, on the lock's page. eval/real-loans/log.ts writes it every hour.
import { type ReactNode, useEffect, useState } from "react";
import { count, dateTime, int } from "../lib/format";
import { Section, Table, Tx } from "../ui";

const REPO = "https://github.com/Dakshhhhh-ops/firebreak", SUMMARY = "https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/mainnet-log/summary.json";
interface Tally { judged: number; allowed: number; refused: number; couldnt_judge: number }
interface Part extends Tally { repaid_at_once: Tally }
export interface LoanLog {
  first_round_at: string; last_round_at: string; covered_from: string; covered_until: string; gaps: unknown[]; live: Part; read_back: Part;
  last_loan: { at: string; pool: string; asset: string; answer: string; tx: string } | null;
}
const utc = (iso: string) => `${dateTime(Date.parse(iso) / 1000)} UTC`;
const adds = (t: Tally) => t.judged >= 0 && t.allowed + t.refused + t.couldnt_judge === t.judged;

/** Throws if the file has another shape, so that a broken one never shows as zero loans. */
export function shown(s: LoanLog, now: number): ReactNode {
  const { live, read_back: back, last_loan: last, gaps } = s;
  if (![live, back, live.repaid_at_once, back.repaid_at_once].every(adds)) throw new Error("no count");
  const row = (name: string, t: Tally) => <tr><td className="lead">{name}</td><td data-l="Judged">{int(t.judged)}</td><td data-l="Allowed">{int(t.allowed)}</td><td data-l="Refused">{int(t.refused)}</td><td data-l="Couldn't be judged">{int(t.couldnt_judge)}</td></tr>;
  return <>
    <p><strong>{live.judged ? <>{count(live.judged, "real loan")} judged live since {utc(s.first_round_at)}: {int(live.allowed)} allowed, {int(live.refused)} refused, {int(live.couldnt_judge)} couldn't be judged.</> : <>No new loan since we started on {utc(s.first_round_at)}.</>}</strong> Live means within 70 minutes of the loan.</p>
    <Table stack label="Real loans by when they were judged">
      <thead><tr><th>When</th><th>Judged</th><th>Allowed</th><th>Refused</th><th>Couldn't be judged</th></tr></thead>
      <tbody>{row("Live", live)}{row("Read back later", back)}</tbody>
    </Table>
    <p>{int(live.repaid_at_once.judged)} of the live ones and {int(back.repaid_at_once.judged)} of the others were paid back in the same transaction. Where the rule couldn't judge, the lock would refuse.</p>
    <p>{last && <>Last loan: {utc(last.at)}, {last.asset} at {last.pool}, {last.answer === "can't be judged" ? "couldn't be judged" : last.answer} <Tx hash={last.tx} net="public" />. </>}Last round: {utc(s.last_round_at)}{now - Date.parse(s.last_round_at) > 7_200_000 && ", more than two hours ago, so this is behind"}. The log covers loans from {utc(s.covered_from)} to {utc(s.covered_until)}{gaps.length > 0 && <>, with <a href={`${REPO}/tree/mainnet-log#gaps`}>{count(gaps.length, "gap")}</a></>}.</p>
  </>;
}

export const load = (): Promise<ReactNode> => fetch(SUMMARY).then((r) => r.json()).then((s: LoanLog) => shown(s, Date.now()))
  .catch(() => <p>The log can't be read right now, so there is no count here. <a href={`${REPO}/tree/mainnet-log`}>Look for it on GitHub</a>.</p>);

export function RealLoans() {
  const [body, setBody] = useState<ReactNode>(<p>Reading the log…</p>);
  useEffect(() => { void load().then(setBody); }, []);
  return (
    <Section id="real-loans" title="Real loans, judged by the lock's rule" note={<p>The two real pools that lend, Fixed v2.1 and BLNT Fixed. They don't use the lock. About every hour a program reads their new loans and asks what the lock's price rule would have said. <a href={`${REPO}/tree/mainnet-log`}>Every loan</a> is public.</p>}>
      {body}
      <p><strong>What this doesn't show:</strong> each loan is judged after it happened, and nothing is stopped. While prices are normal it shows only that honest loans pass. The lock's hourly ceiling isn't counted. <a href={`${REPO}/blob/main/eval/real-loans/README.md#the-public-log-of-new-loans`}>How it works</a>.</p>
    </Section>
  );
}
