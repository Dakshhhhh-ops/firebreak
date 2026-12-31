// "Working now": one row per part of Firebreak, each its last result and its age, read in the visitor's browser from testnet and GitHub.
import { useEffect, useState } from "react";
import { duration } from "../lib/format";
import {
  asRow,
  KEEP,
  TESTNET_PARTS,
  lastRuns,
  PARTS,
  RateLimited,
  type Row,
  testnetReads,
  WORKFLOWS,
  workflowRow,
  type Light,
} from "../lib/status";
import { PageHead } from "../PageHead";
import { Table } from "../ui";

export interface Board {
  /** Null while that part is read. */
  rows: (Row | null)[];
  /** When each part was read, in ms. */
  read: (number | null)[];
  /** Set if GitHub's limit for visitors without an account was hit. */
  limited: RateLimited | null;
}

/** Reads every part once as the page opens. Workflow answers come from the cache when they are a few minutes old or newer. */
export function useBoard(): Board & { now: number } {
  const total = TESTNET_PARTS.length + WORKFLOWS.length;
  const [b, setB] = useState<Board>({ rows: Array(total).fill(null), read: Array(total).fill(null), limited: null });
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let gone = false;
    const reads = testnetReads();
    const set = (i: number, row: Row, at = Date.now(), limited?: RateLimited) =>
      !gone &&
      setB((o) => ({
        rows: o.rows.map((r, j) => (j === i ? row : r)),
        read: o.read.map((r, j) => (j === i ? at : r)),
        limited: limited ?? o.limited,
      }));
    const unread = (part: string, why: string): Row => ({
      part,
      light: "amber",
      said: why,
      at: null,
      allow: null,
      href: null,
    });
    reads.forEach((f, i) =>
      f().then(
        (r) => set(i, asRow(r, Date.now())),
        (e) => set(i, unread(TESTNET_PARTS[i], `Could not be read now: ${(e as Error).message}`)),
      ),
    );
    lastRuns().then(
      ({ runs, at }) =>
        WORKFLOWS.forEach((w, k) =>
          set(reads.length + k, workflowRow(w, runs[w.file], PARTS.crons[w.file] ?? [], Date.now()), at),
        ),
      (e) =>
        WORKFLOWS.forEach((w, k) =>
          set(
            reads.length + k,
            unread(
              w.part,
              e instanceof RateLimited
                ? "Not read: GitHub's hourly limit"
                : `Could not be read now: ${(e as Error).message}`,
            ),
            Date.now(),
            e instanceof RateLimited ? e : undefined,
          ),
        ),
    );
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => {
      gone = true;
      clearInterval(t);
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, when the page opens
  }, []);
  return { ...b, now };
}

const WORD: Record<Light, string> = { green: "Working", amber: "Look", red: "Failed" };
const ago = (at: number | null, now: number) =>
  at === null ? "not known" : `${duration(Math.max(0, (now - at) / 1000))} ago`;

/** Why a part is not green, in a few words: "late: Site check, last run 7 hours ago". */
const why = (r: Row, now: number) =>
  `${r.light === "red" ? "failed" : r.at === null ? "not read" : "late"}: ${r.part}, ${r.at === null ? r.said : `last run ${ago(r.at, now)}`}`;

/** "N/M parts working; late: …; checked X ago", naming each part that is not green, or how many are still being read. */
export function summary({ rows, read }: Board, now: number) {
  const done = rows.filter((r) => r !== null),
    times = read.filter((t) => t !== null);
  if (done.length < rows.length) return `Reading ${rows.length} parts: ${done.length} done…`;
  const off = done.filter((r) => r.light !== "green").map((r) => `; ${why(r, now)}`);
  return `${done.length - off.length}/${rows.length} parts working${off.join("")}; checked ${ago(Math.min(...times), now)}`;
}

export function StatusLine() {
  const b = useBoard();
  return (
    <p className="status-line" aria-live="polite">
      <a href="#/status">{summary(b, b.now)}</a>
    </p>
  );
}

export function StatusBoard({ board, now }: { board: Board; now: number }) {
  return (
    <>
      <p className="status-line" role="status">
        <strong>{summary(board, now)}.</strong>
      </p>
      {board.limited !== null && (
        <p className="missing">
          GitHub's hourly limit for your address is used up
          {board.limited.reset > 0 &&
            `, try again after ${new Date(board.limited.reset * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}
          . The testnet rows are read anyway, and every run is on{" "}
          <a href="https://github.com/Dakshhhhh-ops/firebreak/actions">GitHub</a>.
        </p>
      )}
      <Table label="Every part, read now" stack>
        <thead>
          <tr>
            <th scope="col">Part</th>
            <th scope="col">State</th>
            <th scope="col">Last result</th>
            <th scope="col">When</th>
            <th scope="col">On time if within</th>
            <th scope="col">Evidence</th>
          </tr>
        </thead>
        <tbody>
          {board.rows.map((r, i) =>
            r ? (
              <tr key={i} className={`light-${r.light}`}>
                <th scope="row" className="lead">
                  {r.part}
                </th>
                <td data-l="State">
                  <span className="light" aria-hidden="true" /> {WORD[r.light]}
                </td>
                <td data-l="Last result">{r.said}</td>
                <td data-l="When">{ago(r.at, now)}</td>
                <td data-l="On time if within">
                  {r.allow === null ? "No schedule: a pass is enough" : duration(r.allow / 1000)}
                </td>
                <td data-l="Evidence">{r.href ? <a href={r.href}>{evidenceName(r.href)}</a> : "none"}</td>
              </tr>
            ) : (
              <tr key={i}>
                <td className="lead" colSpan={6}>
                  Reading…
                </td>
              </tr>
            ),
          )}
        </tbody>
      </Table>
    </>
  );
}
const evidenceName = (href: string) =>
  href.includes("/actions/runs/")
    ? "The run"
    : href.includes("/tx/")
      ? "The transaction"
      : new URL(href).hostname === "github.com"
        ? "The workflow"
        : "On stellar.expert";

export function Status() {
  const b = useBoard();
  // The claim list loads with the proof page, not with the first page that shows the summary line.
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    void import("./Proof").then((m) => setCount(m.all.length));
  }, []);
  return (
    <div className="status-page">
      <PageHead tool="status" context="read live">
        <h1>Working now</h1>
        <p className="lede">
          Every part of Firebreak, each with its last result and how old it is. Your browser reads them now: the
          contracts and accounts from Stellar's test network, the workflows from GitHub. Green: it passed, on time for
          its schedule. Amber: late, or not known now. Red: the last result failed.
        </p>
      </PageHead>
      <StatusBoard board={b} now={b.now} />
      <p>
        Every claim on its own: <a href="#/proof">the proof page</a> reads all {count ?? ""} of them again from the
        network, with the same list as its "Check all".
      </p>
      <p className="muted">
        A scheduled workflow is on time within its interval as its file in .github/workflows says it, and as much again
        (at least an hour more), because GitHub starts scheduled runs late. One that only runs when pushed or started by
        hand is green when its last run passed. GitHub answers are kept for {KEEP / 60_000} minutes in this tab.
      </p>
    </div>
  );
}
