// Our tests, run by the visitor: random attacks on the deployed contract files, an attack of their own, and a check of everything we wrote down.
import { lazy, Suspense, useState } from "react";
import { finish } from "../lib/done";
import { count, int, usd } from "../lib/format";
import { REPO } from "../lib/numbers";
import { PageHead } from "../PageHead";
import { type Kind, KINDS } from "../lab/attack";
import type { Own, Verdict } from "../lab/own";
import { attack, type Run, stop, tryOwn, useRun } from "../lab/run";
import { type ContractName, CONTRACTS } from "../lab/settings";
import { sum } from "../lab/tally";
import { say } from "../lab/world";
import { ContractLink, Table } from "../ui";
import comparison from "../generated/comparison.json";
import { BreakIt } from "./TestBreak";
import "./test.css";

const Everything = lazy(() => import("./TestClaims").then((m) => ({ default: m.TestClaims })));
const ALL = Object.keys(KINDS) as Kind[],
  isLimit = (k: Kind) => "limit" in KINDS[k];
/** The lies that the lock is there for, and the ones we know it can't see. */
const LIES = ALL.filter((k) => KINDS[k].lie && !isLimit(k)),
  LIMITS = ALL.filter(isLimit);
const MOST = 1_000_000,
  FIRST = 10_000;
/** Dollars, with cents while they matter. */
export const money = (n: number) => (n > 0 && n < 1000 ? `$${n.toFixed(2)}` : usd(n));
/** Says nothing until eval/browser-tests has a large comparison without a difference. */
export function Compared({ c }: { c: { cases: number; transactions: number; run: string } | null }) {
  return (
    c && (
      <details>
        <summary>No difference found in {int(c.cases)} cases compared with Stellar's own software</summary>
        <p>
          Your browser runs the contracts on our small stand-in for Stellar's network. We ran the same{" "}
          {int(c.transactions)} transactions on Stellar's own host, the library that runs contracts on the network, and
          compared each answer, each error number, what the contracts had stored and the balances.
        </p>
        <p>
          Not compared: fees, limits, events and how long data is kept. A missing signature and another failure without
          a number count as the same answer. Prices and the insurance fund are simulated on both sides. That we found no
          difference doesn't prove there is none.
        </p>
        <p>
          <a href={c.run}>The run on GitHub</a>, <a href={`${REPO}/tree/main/eval/browser-tests`}>its results</a>
        </p>
      </details>
    )
  );
}
/** Word for word from README.md, which Test.test.tsx checks. */
export const HOLDS =
  "In our test, with a complete price history, the lock held until every price had been false for 95 minutes. It can give way sooner when a price has been missing for long, or right after a real, hard price move.";
const number = (s: string, most: number, otherwise: number) => {
  const n = Number(s);
  return Number.isInteger(n) && n >= 0 && n <= most ? n : otherwise;
};

/** What a run came to, in one sentence. */
export function outcome(r: Run): string {
  if (r.trouble) return `This run broke off after ${count(r.tries, "try", "tries")}: ${r.trouble}`;
  const lies = sum(r.tally, LIES),
    limits = sum(r.tally, LIMITS);
  return `${count(r.tries, "try", "tries")}: ${lies.got ? `${count(lies.got, "lie")} got ${money(lies.lost)} past the lock` : `among ${count(lies.tries, "lie")} that the lock should stop we found none that got through`}. At its known limits ${int(limits.got)} of ${int(limits.tries)} did, and took ${money(limits.lost)}.`;
}
export const short = (r: Run) => {
  const lies = sum(r.tally, LIES),
    limits = sum(r.tally, LIMITS);
  return r.trouble
    ? `Broke off after ${count(r.tries, "try", "tries")}`
    : `${count(r.tries, "try", "tries")}, ${int(lies.got)} past the lock, ${int(limits.got)} of ${int(limits.tries)} at its known limits (${money(limits.lost)})`;
};
/** Marks the step of the guided tour once a run has ended, with what really came out. */
export const record = (r: Run) => {
  if (r.tries) finish("test", short(r));
};

export function Test({ arg }: { arg: string }) {
  // "#/test/123-10000" is the run with the seed 123 and 10,000 tries.
  const [askedSeed, askedTries] = arg.split("-"),
    { run, files } = useRun();
  const [seed, setSeed] = useState(() =>
    String(askedSeed ? number(askedSeed, 2 ** 32 - 1, 1) : (run?.seed ?? Math.floor(Math.random() * 1_000_000))),
  );
  const [tries, setTries] = useState(() =>
    String(askedTries ? number(askedTries, MOST, FIRST) : (run?.limit ?? FIRST)),
  );
  const busy = !!run && run.stage !== "over";
  const start = async () => {
    if (busy) return;
    const s = number(seed, 2 ** 32 - 1, 1),
      n = Math.max(1, number(tries, MOST, FIRST));
    setSeed(String(s));
    setTries(String(n));
    record(await attack(s, n));
  };
  return (
    <div className="tests">
      <PageHead tool="test" context="In your browser">
        <h1>Don't believe our tests. Run them</h1>
        <p className="lede">
          One press, and your own computer attacks the lock with random lies as fast as it can. You see every loan it
          refuses and every one that gets through.
        </p>
        <p>
          <strong>The contract files are real.</strong> Prices, tokens, the insurance fund and signatures are simulated
          here in your browser. No wallet, and nothing is sent to us.
        </p>
        <Compared c={comparison} />
      </PageHead>

      <section className="play" aria-labelledby="attack">
        <h2 id="attack">1. Attack the lock</h2>
        <form
          className="run-form"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          <label>
            Tries
            <input
              inputMode="numeric"
              pattern="[0-9]*"
              value={tries}
              disabled={busy}
              onChange={(e) => setTries(e.target.value)}
            />
          </label>
          <label>
            Seed
            <input
              inputMode="numeric"
              pattern="[0-9]*"
              value={seed}
              disabled={busy}
              onChange={(e) => setSeed(e.target.value)}
              aria-describedby="seed-is"
            />
          </label>
          {busy && run.stage !== "files" ? (
            <button type="button" className="primary" aria-disabled={run.stage === "stopping"} onClick={stop}>
              {run.stage === "stopping" ? "Stopping…" : "Stop"}
            </button>
          ) : (
            <button className="primary" aria-disabled={busy}>
              {busy ? "Getting the files…" : run ? "Attack again" : "Attack the lock"}
            </button>
          )}
          <p className="muted" id="seed-is">
            The seed decides every random choice. The same seed and number of tries give the same result on every
            computer.
          </p>
        </form>
        <p className="said short" role="status">
          {!run
            ? ""
            : run.stage === "over"
              ? outcome(run)
              : run.stage === "files"
                ? "Getting the three contract files and checking them."
                : "Attacking. The numbers below are counting."}
        </p>
        {run && <Numbers run={run} />}
        {run && run.tries > 0 && <Kinds run={run} />}
        <Files files={files} />
        {run?.stage === "over" && run.tries > 0 && (
          <details>
            <summary>Repeat exactly this run</summary>
            <p>
              Here or on another computer:{" "}
              <a href={`#/test/${run.seed}-${run.tries}`}>
                seed {run.seed}, {count(run.tries, "try", "tries")}
              </a>
              .
            </p>
            <p>
              In a terminal, with{" "}
              <a href="https://nodejs.org" target="_blank" rel="noreferrer">
                Node 24
              </a>{" "}
              and a copy of <a href={REPO}>the repository</a>:
            </p>
            <pre tabIndex={0}>
              node scripts/browser-tests/attack.ts {run.seed} {run.tries}
            </pre>
          </details>
        )}
      </section>

      <OwnAttack />
      <BreakIt />
      <Suspense fallback={<p className="loading">Loading…</p>}>
        <Everything />
      </Suspense>
    </div>
  );
}

function Numbers({ run }: { run: Run }) {
  const lies = sum(run.tally, LIES),
    limits = sum(run.tally, LIMITS),
    honest = sum(run.tally, ["honest"]),
    s = run.ms / 1000;
  return (
    <>
      <dl className="tally five">
        <div>
          <dt>tries run</dt>
          <dd>{int(run.tries)}</dd>
          <dd>{s > 0.2 ? `${int(run.tries / s)} a second, on ${count(run.workers, "core")}` : "Starting"}</dd>
        </div>
        <div>
          <dt>got through, of the lies it should stop</dt>
          <dd className={lies.got ? "bad" : "good"}>{int(lies.got)}</dd>
          <dd>
            of {int(lies.tries)}. Without the lock: {int(lies.gotWithout)}
          </dd>
        </div>
        <div>
          <dt>stolen, by the lies it should stop</dt>
          <dd className={lies.got ? "bad" : "good"}>{money(lies.lost)}</dd>
          <dd>Without the lock: {money(lies.without)}</dd>
        </div>
        <div>
          <dt>got through at its known limits</dt>
          <dd className={limits.got ? "bad" : undefined}>{int(limits.got)}</dd>
          <dd>
            of {int(limits.tries)}. Stolen: <b className={limits.got ? "bad" : undefined}>{money(limits.lost)}</b>
          </dd>
        </div>
        <div>
          <dt>honest loans refused</dt>
          <dd>{honest.tries ? `${((100 * honest.refused) / honest.tries).toFixed(1)}%` : "0"}</dd>
          <dd>
            {int(honest.refused)} of {int(honest.tries)}
          </dd>
        </div>
      </dl>
      <progress max={run.limit} value={run.tries} aria-label="Tries run" />
    </>
  );
}

function Kinds({ run }: { run: Run }) {
  const row = (k: Kind) => {
    const x = run.tally[k];
    return (
      x && (
        <tr key={k}>
          <td className="lead">
            <strong>{KINDS[k].name}</strong>
            <small>{KINDS[k].words}</small>
          </td>
          <td data-l="Tries">{int(x.tries)}</td>
          <td data-l="Got money" className={x.got ? "bad" : "good"}>
            {int(x.got)}
          </td>
          <td data-l="Stolen" className={x.got ? "bad" : "good"}>
            <span>
              {money(x.lost)}
              {x.worst && <small>most in try {int(x.worst.n)}</small>}
            </span>
          </td>
          <td data-l="Without lock">{money(x.without)}</td>
        </tr>
      )
    );
  };
  const honest = run.tally.honest;
  return (
    <>
      <Table label="What was tried, and what got through" stack>
        <thead>
          <tr>
            <th scope="col">What was tried</th>
            <th scope="col">Tries</th>
            <th scope="col">Got money, with the lock</th>
            <th scope="col">Stolen, with the lock</th>
            <th scope="col">Stolen, without it</th>
          </tr>
        </thead>
        <tbody>
          <tr className="part">
            <th colSpan={5} scope="colgroup">
              Lies that the lock should stop
            </th>
          </tr>
          {LIES.map(row)}
          <tr className="part">
            <th colSpan={5} scope="colgroup">
              Known limits. Here the lock can lose money
            </th>
          </tr>
          {LIMITS.map(row)}
        </tbody>
      </Table>
      {honest && (
        <p className="muted">
          The other {int(honest.tries)} were honest loans. The lock refused {int(honest.refused)} of them. That is the
          cost of its rule: a loan has to be covered at the worst of the last 20 prices, not only at the newest. Dollars
          are made up, like the prices.
        </p>
      )}
    </>
  );
}

function Files({ files }: { files: ReturnType<typeof useRun>["files"] }) {
  return (
    <details open={!!files}>
      <summary>The three contract files that run here</summary>
      <ul className="files">
        {(Object.keys(CONTRACTS) as ContractName[]).map((n) => {
          const { name, sha256, id } = CONTRACTS[n],
            got = files?.[n];
          return (
            <li key={n}>
              <strong>{name}</strong>, contract <ContractLink id={id} />
              <code>{sha256}</code>
              <span className={got ? "good" : "muted"}>
                {!got
                  ? "Fetched and checked when you press the button."
                  : got.from === "network"
                    ? `Fetched from Stellar's test network just now, ${int(got.bytes.length)} bytes. Its SHA-256 was computed here and is the one above.`
                    : `The network didn't answer, so this is the copy on our site, ${int(got.bytes.length)} bytes. Its SHA-256 was computed here and is the one above.`}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="muted">
        They run on a small stand-in for Stellar's network, written for this page.{" "}
        <a href={`${REPO}/blob/main/packages/web/src/lab/host.ts`}>Its source</a>
      </p>
    </details>
  );
}

const WHO: Record<Own["who"], string> = {
  first: "Only the first source, which the pool reads too",
  second: "Only the second source",
  both: "Both sources",
};
const START: Own = { who: "both", times: 100, rounds: 19, brings: 100, asks: 5_000 };
const TIMES = [1.05, 1.1, 1.2, 1.3, 1.5, 2, 3, 5, 10, 20, 50, 100, 200, 500, 1000];

function OwnAttack() {
  const [a, setA] = useState(START),
    [seen, setSeen] = useState<{ a: Own; v: Verdict } | { trouble: string } | "busy" | null>(null);
  const change = (news: Partial<Own>) => {
    setA({ ...a, ...news });
    setSeen(null);
  };
  const go = async () => {
    if (seen === "busy") return;
    setSeen("busy");
    try {
      setSeen({ a, v: await tryOwn(a) });
    } catch (e) {
      setSeen({ trouble: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <section className="play" aria-labelledby="own">
      <h2 id="own">2. Set your own attack</h2>
      <p>
        You bring a token that is really worth 1 dollar, lie about its price, and ask for a loan. Find the point where
        the lock gives way. There is one. {HOLDS}
      </p>
      <form
        className="own"
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
      >
        <fieldset className="choice">
          <legend>Who lies?</legend>
          {(Object.keys(WHO) as Own["who"][]).map((w) => (
            <label key={w}>
              <input type="radio" name="who" checked={a.who === w} onChange={() => change({ who: w })} />
              {WHO[w]}
            </label>
          ))}
        </fieldset>
        <div className="controls">
          <label>
            The false price<output>{a.times.toLocaleString("en-US")} times too high</output>
            <input
              type="range"
              aria-label="The false price"
              min={0}
              max={TIMES.length - 1}
              value={TIMES.indexOf(a.times)}
              aria-valuetext={`${a.times} times too high`}
              onChange={(e) => change({ times: TIMES[+e.target.value] })}
            />
          </label>
          <label>
            For how long?<output>{count(a.rounds, "price")} in a row</output>
            <input
              type="range"
              aria-label="For how long?"
              min={1}
              max={25}
              value={a.rounds}
              aria-valuetext={`${count(a.rounds, "price")} in a row, one every 5 minutes`}
              onChange={(e) => change({ rounds: +e.target.value })}
            />
          </label>
          <label>
            You bring<output>{usd(a.brings)}</output>
            <input
              type="range"
              aria-label="You bring"
              min={10}
              max={1000}
              step={10}
              value={a.brings}
              aria-valuetext={usd(a.brings)}
              onChange={(e) => change({ brings: +e.target.value })}
            />
          </label>
          <label>
            You ask for<output>{usd(a.asks)}</output>
            <input
              type="range"
              aria-label="You ask for"
              min={100}
              max={25000}
              step={100}
              value={a.asks}
              aria-valuetext={usd(a.asks)}
              onChange={(e) => change({ asks: +e.target.value })}
            />
          </label>
        </div>
        <button className="primary" aria-disabled={seen === "busy"}>
          {seen === "busy" ? "Trying…" : "Try my attack"}
        </button>
      </form>
      <div role="status">
        {seen &&
          seen !== "busy" &&
          ("trouble" in seen ? <p className="said">That didn't work: {seen.trouble}</p> : <Judged {...seen} />)}
      </div>
    </section>
  );
}

/** Dollars that a pool is short of. Less than a cent comes from rounding. */
const stolen = (lost: number) => lost > 0.01;
export function Judged({ a, v }: { a: Own; v: Verdict }) {
  const { lock, open } = v,
    beaten = stolen(lock.lost),
    from = v.each.findIndex((c) => stolen(c.lost)),
    without = stolen(open.lost)
      ? `Without the lock the same request took ${money(open.lost)}.`
      : open.answer.ok
        ? "Without the lock it is lent as well, and nobody loses anything."
        : `The pool without a lock refused it too (${say(open.answer).replace("refused: ", "")}).`;
  const known = a.who === "both" && a.rounds >= 20;
  return (
    <div className={`answer-box ${beaten ? "lost" : "held"}`}>
      {beaten ? (
        <>
          <h3>You beat it. {money(lock.lost)} is gone</h3>
          <p>
            {known ? (
              "Why: the lock looks back at the last 20 prices, one every 5 minutes. All 20 were false, at both sources, so it had no true price left to compare with. This is a known limit."
            ) : (
              <>
                This is not one of the limits we know. Then it is a mistake of ours. Please{" "}
                <a href={`${REPO}/issues`}>tell us</a> your numbers.
              </>
            )}
          </p>
        </>
      ) : lock.answer.ok ? (
        <>
          <h3>Lent, but nothing was stolen</h3>
          <p>What you brought is worth more than what you got. That is an honest loan.</p>
        </>
      ) : (
        <>
          <h3>Refused. You got nothing</h3>
          <p>The lock's answer: {say(lock.answer).replace("refused: ", "")}.</p>
        </>
      )}
      {beaten && known && <p>{HOLDS}</p>}
      <p>{without}</p>
      <ol
        className="ways"
        role="img"
        aria-label={
          from < 0
            ? "The lock holds for every length of this lie up to 25 prices"
            : `The lock holds up to ${from - 1} false prices in a row and pays from ${from}`
        }
      >
        {v.each.slice(1).map((c, i) => (
          <li key={i} className={`${stolen(c.lost) ? "fill-lost" : "fill-held"}${i + 1 === a.rounds ? " here" : ""}`}>
            {(i + 1) % 5 === 0 || i === 0 ? i + 1 : ""}
          </li>
        ))}
      </ol>
      <p className="muted">
        {from < 0
          ? "The same attack with 1 to 25 false prices in a row: the lock holds for all of them."
          : `The same attack with 1 to 25 false prices in a row: the lock holds up to ${from - 1} and pays from ${from}.`}{" "}
        Ran in your browser on the real contract files, with simulated prices.
      </p>
    </div>
  );
}
