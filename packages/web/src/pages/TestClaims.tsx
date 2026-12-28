// Part 3 of "Run our tests": the claims of the proof page, every recorded transaction and the newest calls of the public logs, compared with Stellar's servers.
import { type ReactNode, useEffect, useRef, useState } from "react";
import packed from "../generated/receipts.json";
import { finish } from "../lib/done";
import { count, int } from "../lib/format";
import { REPO } from "../lib/numbers";
import { liveCtx } from "../lib/proof";
import { type Compared, compare, type LogName, LOGS, type Packed, readLog, unpack } from "../lib/receipts";
import { Tx } from "../ui";
import { all, look, type Result, state, WORD } from "./Proof";

const records = packed ? unpack(packed as unknown as Packed) : [];
/** The old log's calls come from many accounts, and each account is a request to the public server. So we look at fewer of them. */
const NEWEST: Record<LogName, number> = { "worst-price-log": 200, "attack-log": 60 };
const GROUPS = ["records", ...Object.keys(NEWEST)] as ("records" | LogName)[];
interface Group {
  of: number;
  note: string;
  c: Compared | null;
  over: boolean;
  trouble?: string;
}
type Groups = Partial<Record<(typeof GROUPS)[number], Group>>;

/** Everything looked at so far. What couldn't be looked at is never counted as passed. */
export function totals(claims: (Result | undefined)[], groups: Groups) {
  const said = claims.map(state),
    of = Object.values(groups);
  const n = (s: string) => said.filter((x) => x === s).length,
    m = (f: (c: Compared) => number) => of.reduce((n, g) => n + (g.c ? f(g.c) : 0), 0);
  return {
    passed: n("pass") + m((c) => c.same),
    failed: n("fail") + m((c) => c.different.length),
    unreachable: n("unknown") + m((c) => c.unreachable) + of.filter((g) => g.trouble).length,
  };
}

export function TestClaims() {
  const [results, setResults] = useState<Record<string, Result>>({}),
    [groups, setGroups] = useState<Groups>({});
  const [busy, setBusy] = useState(false),
    [ran, setRan] = useState(false),
    halt = useRef<AbortController | null>(null);
  useEffect(() => () => halt.current?.abort(), []);
  const run = async () => {
    if (busy) return;
    const { signal } = (halt.current = new AbortController());
    let claims: Record<string, Result> = {},
      seen: Groups = {};
    const claim = (id: string, r: Result) => setResults((claims = { ...claims, [id]: r })),
      group = (k: keyof Groups, g: Partial<Group>) =>
        setGroups((seen = { ...seen, [k]: { of: 0, note: "", c: null, over: false, ...seen[k], ...g } }));
    setBusy(true);
    setRan(false);
    setResults({});
    setGroups({});
    const ctx = liveCtx();
    for (const c of all) {
      if (signal.aborted) break;
      claim(c.id, "checking");
      claim(c.id, await look(c, ctx));
    }
    for (const k of GROUPS) {
      if (signal.aborted) break;
      try {
        const { calls, note } =
          k === "records"
            ? { calls: records, note: "" }
            : await readLog(k, NEWEST[k]).then((l) => ({
                calls: l.calls,
                note: `the newest ${count(l.rounds, "round")}`,
              }));
        group(k, { of: calls.length, note });
        await compare(calls, (c) => group(k, { c }), { signal });
        group(k, { over: true });
      } catch (e) {
        group(k, { over: true, trouble: e instanceof Error ? e.message : String(e) });
      }
    }
    const t = totals(Object.values(claims), seen);
    finish(
      "test",
      `${count(t.passed + t.failed, "claim or transaction", "claims and transactions")} checked, ${int(t.failed)} failed, ${int(t.unreachable)} not reachable`,
    );
    if (halt.current?.signal === signal) {
      setBusy(false);
      setRan(true);
    }
  };
  const t = totals(
      all.map((c) => results[c.id]),
      groups,
    ),
    begun = busy || ran;
  return (
    <section className="play" aria-labelledby="everything">
      <h2 id="everything">4. Check everything we claim</h2>
      <p>
        Your browser asks Stellar's public servers, not ours, about {all.length} claims and {int(records.length)}{" "}
        transactions that we recorded on the test network. Then it reads our two public attack logs on GitHub and checks
        their newest calls the same way. It takes a few minutes, because those servers are there for everybody.
      </p>
      <div className="actions">
        {busy ? (
          <button className="primary" onClick={() => halt.current?.abort()}>
            Stop
          </button>
        ) : (
          <button className="primary" onClick={() => void run()}>
            {ran ? "Check everything again" : "Check everything"}
          </button>
        )}
      </div>
      <p className="said short" role="status">
        {busy
          ? "Checking. The numbers below are counting."
          : ran
            ? `${count(t.passed, "check")} confirmed, ${int(t.failed)} failed, ${int(t.unreachable)} could not be reached.`
            : ""}
      </p>
      {begun && (
        <dl className="tally sums">
          <div>
            <dt>confirmed</dt>
            <dd className="good">{int(t.passed)}</dd>
          </div>
          <div>
            <dt>failed</dt>
            <dd className={t.failed ? "bad" : undefined}>{int(t.failed)}</dd>
          </div>
          <div>
            <dt>not reachable</dt>
            <dd>{int(t.unreachable)}</dd>
          </div>
        </dl>
      )}
      {begun && (
        <ul className="checks">
          {GROUPS.map((k) => (
            <GroupRow
              key={k}
              name={
                k === "records" ? (
                  <>
                    Recorded transactions in <a href={`${REPO}/tree/main/deployments/evidence`}>deployments/evidence</a>
                  </>
                ) : (
                  <>
                    <a href={`${REPO}/tree/${k}`}>{LOGS[k]}</a>
                  </>
                )
              }
              g={groups[k]}
              what={k}
            />
          ))}
          {all.map((c) => {
            const r = results[c.id],
              s = state(r);
            return (
              <li key={c.id}>
                <span className={`badge ${s}`}>{WORD[s]}</span>
                <div>
                  {c.title}
                  {r && r !== "checking" && <small className="block">{"unknown" in r ? r.unknown : r.detail}</small>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <details>
        <summary>What each check compares</summary>
        <p>
          For a recorded transaction: that the network has it, in the ledger we wrote down, that it worked or failed as
          we say, and that the signed request and its result are the same, by their SHA-256. The result contains the
          network's own hash of what the call returned and of the events it wrote. For a call in a log: that the network
          has it, from that wallet, and that it worked or failed as the log says.
        </p>
        <p>
          How each of the {all.length} claims is checked stands on <a href="#/proof">the proof page</a>.
        </p>
      </details>
      <details>
        <summary>What still needs a terminal, and why</summary>
        <ul className="plain">
          <li>
            <strong>That the contract files come from our source.</strong> It takes the Rust compiler, which doesn't run
            in a browser.
          </li>
          <li>
            <strong>The tests of the source code, and those with mistakes planted in it.</strong> Each mistake is a new
            build, so the compiler again.
          </li>
          <li>
            <strong>The runs over months of recorded prices.</strong> The price files are large, and the program is
            written in Rust.
          </li>
        </ul>
        <p>
          The commands are in <a href={`${REPO}/blob/main/docs/VERIFICATION.md`}>docs/VERIFICATION.md</a>.
        </p>
      </details>
    </section>
  );
}

function GroupRow({ name, g, what }: { name: ReactNode; g: Group | undefined; what: string }) {
  const c = g?.c,
    s = !g
      ? "none"
      : !g.over
        ? "checking"
        : c?.different.length
          ? "fail"
          : g.trouble || c?.unreachable || (c?.asked ?? 0) < g.of
            ? "unknown"
            : "pass";
  return (
    <li>
      <span className={`badge ${s}`}>{s === "unknown" ? "Not complete" : WORD[s]}</span>
      <div>
        {name}
        {g && (
          <>
            :{" "}
            <strong>
              {int(c?.same ?? 0)} of {int(g.of)}
            </strong>{" "}
            are as we wrote them down{g.note && `, from ${g.note}`}
          </>
        )}
        {!!c?.unreachable && (
          <small className="block">
            {int(c.unreachable)} not reachable. {c.why}
          </small>
        )}
        {g?.trouble && <small className="block">Couldn't read it. {g.trouble}</small>}
        {!!c?.different.length && (
          <ul className="plain">
            {c.different.slice(0, 10).map((d) => (
              <li key={d.hash}>
                <Tx hash={d.hash} /> {d.why}
              </li>
            ))}
          </ul>
        )}
        {!!c?.different.length && c.different.length > 10 && (
          <small className="block">and {int(c.different.length - 10)} more</small>
        )}
        {!g && (
          <small className="block">
            {what === "records" ? "After the claims below." : "After the recorded transactions."}
          </small>
        )}
      </div>
    </li>
  );
}
