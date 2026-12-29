// Real thefts caused by a wrong price: the recorded prices run through our rule, beside a pool without a lock. The losses stand in the same list.
import { useEffect, useMemo, useRef, useState } from "react";
import { finish } from "../lib/done";
import { calculated, type Answer, type Case, crashOf, type Data, DATA, lineOf, roundsOf, sumUp } from "../lib/famous";
import type { Question } from "../lib/famous-contract";
import { clock, count, date, int, pct, price as plain } from "../lib/format";
import { REPO } from "../lib/numbers";
import { PageHead } from "../PageHead";
import { gotCodes, words } from "../lab/run";
import { CONTRACTS } from "../lab/settings";
import { ContractLink, Missing } from "../ui";
import "./famous.css";

const FOLDER = `${REPO}/tree/main/eval/attacks-elsewhere`;
const SHOWS = 3000;
export const millions = (usd: number) => `$${(usd / 1e6).toFixed(1)} million`;
const day = (iso: string) => date(Date.parse(iso) / 1000);
/** Refused by RULES.md, but some of it got through. */
const inPart = (s: ReturnType<typeof sumUp>) => s.verdict === "refused" && s.refused < s.n;
const isCrash = (c: Case) => c.id === "crash";
const thing = (c: Case, n: number) => count(n, c.reads ? "price check" : isCrash(c) ? "honest loan" : "loan");
/** Prices from a fraction of a cent to a one with 18 zeros. */
export function said(n: number, unit: string | null) {
  const e = Math.floor(Math.log10(n)),
    big = e >= 9,
    text = big
      ? `${+(n / 10 ** e).toFixed(1)} × 10${[...String(e)].map((x) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[+x]).join("")}`
      : plain(+n.toPrecision(4));
  return unit === "dollars" ? `$${text}` : unit?.startsWith("times") ? `${text}×` : `${text} ${unit}`;
}

/** What came out, in one or two sentences. */
export function outcome(c: Case, answers: Answer[], limit: number): string {
  const s = sumUp(c.asks, answers),
    rest = "the middle of the 19 prices before it",
    far = s.most >= 1_000_000 ? `more than 100 times ${rest}` : `up to ${pct(s.most)} away from ${rest}`;
  if (isCrash(c))
    return `Our lock lends for ${thing(c, s.n - s.refused)} and refuses ${int(s.refused)}. We count all of those as false alarms: the coin really crashed, and its price moved faster than our limit of ${pct(limit)}.`;
  if (s.verdict === "paid")
    return `Our lock paid too. It saw no jump: the price was ${far.replace("up to", "at most")}, and it only refuses above ${pct(limit)}.`;
  if (s.refused < s.n)
    return `Our lock refused ${int(s.refused)} of ${thing(c, s.n)}${c.reads ? "" : `, with ${(s.share * 100).toFixed(1)}% of the money`}. The rest got through. The limit is ${pct(limit)}.`;
  return `Our lock refused. The price was ${far}. The limit is ${pct(limit)}.`;
}

interface Ran {
  id: string;
  answers: Answer[];
  /** Why the contract file could not answer. Then the page has calculated. */ trouble?: string;
}
async function ask(c: Case, d: Data): Promise<Ran> {
  let worker: Worker | undefined;
  try {
    const { engine } = await gotCodes();
    worker = new Worker(new URL("../lib/famous.worker.ts", import.meta.url), { type: "module" });
    const answers = await new Promise<Answer[]>((yes, no) => {
      worker!.onmessage = (e: MessageEvent<Answer[]>) => yes(e.data);
      worker!.onerror = (e) => {
        e.preventDefault();
        no(new Error(e.message || "it did not start"));
      };
      worker!.postMessage({
        engine,
        policy: d.policy,
        asks: c.asks.map((a) => ({ at: a.at, rounds: roundsOf(a) })),
      } satisfies Question);
    });
    return { id: c.id, answers };
  } catch (e) {
    return { id: c.id, answers: calculated(c.asks, d.policy), trouble: words(e) };
  } finally {
    worker?.terminate();
  }
}

export const Famous = ({ arg = "" }: { arg?: string }) =>
  DATA ? (
    <Page d={DATA} arg={arg} />
  ) : (
    <Missing file="eval/attacks-elsewhere">The prices of the thefts are not there.</Missing>
  );

function Page({ d, arg }: { d: Data; arg: string }) {
  // The list is calculated when the page opens. The button asks the contract file.
  const all = useMemo(
    () =>
      [...d.cases]
        .sort((a, b) => b.loss_usd - a.loss_usd)
        .concat(crashOf(d))
        .map((c) => ({ c, s: sumUp(c.asks, calculated(c.asks, d.policy)) })),
    [d],
  );
  const known = (id: string) => all.some(({ c }) => c.id === id);
  const [id, setId] = useState(known(arg) ? arg : all[0].c.id),
    [ran, setRan] = useState<Ran | "asking" | null>(null),
    [part, setPart] = useState(0);
  const c = all.find((x) => x.c.id === id)!.c,
    title = useRef<HTMLHeadingElement>(null),
    stage = useRef<HTMLElement>(null),
    turn = useRef(0);
  useEffect(() => {
    if (known(arg)) pick(arg, false);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only a new address picks a case, and the list never changes
  }, [arg]);
  useEffect(
    () => () => {
      turn.current++;
    },
    [],
  );
  function pick(next: string, go = true) {
    turn.current++;
    setId(next);
    setRan(null);
    setPart(0);
    if (!go) return;
    title.current?.focus({ preventScroll: true });
    stage.current?.scrollIntoView({
      block: "start",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }
  const start = async () => {
    if (ran === "asking" || (ran && part < 1)) return;
    const mine = ++turn.current;
    setRan("asking");
    setPart(0);
    const r = await ask(c, d);
    if (mine !== turn.current) return;
    setRan(r);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) setPart(1);
    else {
      const from = performance.now(),
        step = () => {
          if (mine !== turn.current) return;
          const p = Math.min(1, (performance.now() - from) / SHOWS);
          setPart(p);
          if (p < 1) requestAnimationFrame(step);
        };
      requestAnimationFrame(step);
    }
    const s = sumUp(c.asks, r.answers);
    finish(
      "famous",
      isCrash(c)
        ? `LUNA's crash: our lock refused ${int(s.refused)} of ${thing(c, s.n)}.`
        : `${c.protocol}: our lock ${s.verdict === "paid" ? "paid too" : `refused ${int(s.refused)} of ${thing(c, s.n)}`}.`,
    );
  };
  const thefts = all.filter((x) => !isCrash(x.c)),
    n = (v: string) => thefts.filter((x) => x.s.verdict === v).length,
    crash = all.at(-1)!,
    partly = thefts.filter((x) => inPart(x.s)).length;
  const busy = ran === "asking" || (!!ran && part < 1),
    over = !!ran && ran !== "asking" && part >= 1;
  const row = ({ c: x, s }: (typeof all)[number]) => (
    <li key={x.id}>
      <button aria-current={x.id === id || undefined} onClick={() => pick(x.id)}>
        <span>
          <strong>{isCrash(x) ? "LUNA's crash" : x.protocol}</strong>{" "}
          <small>{isCrash(x) ? "9 to 12 May 2022, no theft" : day(x.date)}</small>
        </span>
        <span className="lost">{isCrash(x) ? `${int(s.n)} honest loans` : millions(x.loss_usd)}</span>
        <span
          className={`badge ${{ refused: "pass", paid: "fail", none: "unknown" }[isCrash(x) ? "paid" : s.verdict]}`}
        >
          {isCrash(x)
            ? `${int(s.refused)} refused`
            : inPart(s)
              ? `${s.refused} of ${s.n} refused`
              : { refused: "Refused", paid: "Lock paid", none: "No prices found" }[s.verdict]}
        </span>
      </button>
    </li>
  );
  return (
    <div className="door thief famous">
      <PageHead tool="famous" context="Calculated afterwards">
        <h1>Famous thefts, run again</h1>
        <p className="lede">
          Pick a real theft that a wrong price made possible. One press sends the prices of that day to the contract
          that judges prices for our lock. It is not the whole lock. It refuses {n("refused")}, {partly} of them only in
          part, and lets {n("paid")} through.
        </p>
        <p>
          <strong>None of these protocols used our lock.</strong> Only YieldBlox was on Stellar. We assume that somebody
          had stored each price every five minutes, which elsewhere was not so. And a thief who knew our rule would have
          acted differently.
        </p>
      </PageHead>
      <div className="again">
        <section className="play" ref={stage} aria-labelledby="case">
          <h2 id="case" ref={title} tabIndex={-1}>
            {isCrash(c) ? "LUNA's crash" : c.protocol}
            <small> {isCrash(c) ? "No theft: 9 to 12 May 2022" : `${c.chain}, ${day(c.date)}`}</small>
          </h2>
          {isCrash(c) ? (
            <p>A real crash, at the price source of Venus. For every price, somebody asks for an honest loan.</p>
          ) : (
            <p>
              {millions(c.loss_usd)} lost{c.returned_usd > 0 && `, ${millions(c.returned_usd)} of it came back`}. What
              moved the price? {c.moved_by[0].toUpperCase() + c.moved_by.slice(1)}.
            </p>
          )}
          {c.asks.length ? (
            <>
              <div className="actions">
                <button className="primary" aria-disabled={busy} onClick={() => void start()}>
                  {ran === "asking"
                    ? "Asking the contract…"
                    : busy
                      ? "Running…"
                      : ran
                        ? "Run it again"
                        : isCrash(c)
                          ? "Run the crash"
                          : "Run the theft again"}
                </button>
              </div>
              <p className="said" role="status">
                {over ? outcome(c, ran.answers, d.policy.max_dev_bps) : ""}
              </p>
              <Picture c={c} answers={ran && ran !== "asking" ? ran.answers : null} part={part} />
              {over && (
                <p className="muted">
                  {ran.trouble ? (
                    <>
                      <strong>Calculated</strong> with this page's copy of the rule, because the contract file could not
                      answer: {ran.trouble}
                    </>
                  ) : (
                    <>
                      <strong>Answered by the contract file</strong> that judges prices for our lock, running in your
                      browser.
                    </>
                  )}
                </p>
              )}
            </>
          ) : (
            <div className="missing">
              <p>
                <strong>No prices found, so there is nothing to run.</strong>
              </p>
              <p>
                {c.prices === "report"
                  ? "Reports give only a price before and one after. That is no record of the day, so this page gives no answer."
                  : "In our count that speaks against us: it stands there as a theft that gets through."}
              </p>
            </div>
          )}
          {c.note && !isCrash(c) && <p>{c.note}</p>}
          <About c={c} d={d} />
        </section>
        <section className="cases" aria-labelledby="cases">
          <h2 id="cases">The {thefts.length} largest since 2020</h2>
          <p className="muted">
            {n("refused")} refused, {partly} of them only in part. {n("paid")} where our lock paid, {n("none")} without
            prices.
          </p>
          <ul>{thefts.map(row)}</ul>
          <h2>Honest loans in a real crash</h2>
          <ul>{row(crash)}</ul>
          <p className="muted">
            In the month before three of these thefts we also looked up real loans. The rule would have refused{" "}
            {d.real_loans.reduce((s, r) => s + r.refused.length, 0)} of{" "}
            {int(d.real_loans.reduce((s, r) => s + r.judged, 0))}.
          </p>
        </section>
      </div>
    </div>
  );
}

function About({ c, d }: { c: Case; d: Data }) {
  const explorer: Record<string, string> = {
    "inverse-2022-04": "https://etherscan.io/tx/",
    "moonwell-2026-08": "https://basescan.org/tx/",
  };
  return (
    <details>
      <summary>Where this comes from, and what it doesn't show</summary>
      {!isCrash(c) && (
        <p>
          {c.protocol}'s price source: {c.price_source}.{" "}
          <a href={c.url} target="_blank" rel="noreferrer">
            A report on this theft
          </a>
          . The amount is the lowest that we found in the reports.
        </p>
      )}
      <p>
        The prices are in <a href={FOLDER}>our repository</a>, read from public nodes.{" "}
        <a href={`${REPO}/blob/main/eval/attacks-elsewhere/RULES.md`}>What counts</a> was written before we counted.
        {!isCrash(c) &&
          c.reads &&
          " For a theft inside one transaction we have each price that the lender read there, so a square is a price check and not a loan."}
        {isCrash(c) && " These are not real loans: each price stands for somebody who asks at that moment."}
      </p>
      <p>
        What runs here is <ContractLink id={CONTRACTS.engine.id} />, the contract that judges prices for our lock on the
        test network, on a small stand-in for Stellar. It has the numbers that we froze before: the newest price against
        the middle of the 19 before it, at most {pct(d.policy.max_dev_bps)} away. The list beside it is calculated by
        this page with the same rule, and a test compares both with{" "}
        <a href={`${REPO}/blob/main/eval/attacks-elsewhere/count.ts`}>the count</a>.
      </p>
      <p>
        Our lock on the test network also wants a second price source, counts at the worst of the last 20 prices and has
        a ceiling for each hour. We found no second prices for these thefts, so none of that is in the answers here.
      </p>
      <p>
        Real loans that the rule would have refused:{" "}
        {d.real_loans
          .filter((r) => r.refused.length)
          .map((r) => (
            <span key={r.id}>
              {r.protocol}{" "}
              {r.refused.map((tx, i) => (
                <span key={tx}>
                  {i > 0 && ", "}
                  <a
                    href={explorer[r.id] + tx}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Loan ${i + 1} at ${r.protocol}`}
                  >
                    {i + 1}
                  </a>
                </span>
              ))}{" "}
              of {int(r.judged)}.{" "}
            </span>
          ))}
        {d.real_loans
          .filter((r) => !r.refused.length)
          .map((r) => `${r.protocol} none of ${int(r.judged)}.`)
          .join(" ")}
      </p>
    </details>
  );
}

/** The width that the prices take. The rest is room for the last label. */
const WIDE = 96;
/** The price of that day, and under it both pools with a square for each question. It is drawn up to `part` of the time. */
export function Picture({ c, answers, part }: { c: Case; answers: Answer[] | null; part: number }) {
  const { path, x, start, label, ends, log } = useMemo(() => {
    const line = lineOf(c.asks),
      from = line[0].ts,
      to = line.at(-1)!.ts,
      unit = 10 ** c.decimals,
      prices = line.map((p) => p.price),
      at = (ts: number) => (WIDE * (ts - from)) / (to - from);
    const middle = prices[0],
      high = Math.max(...prices),
      low = Math.min(...prices),
      log = high / low > 4;
    // A small move has to look small, so the picture never shows less than a fifth up and down.
    const [bottom, top] = log
        ? [Math.log(low), Math.log(high)]
        : [Math.min(low, middle * 0.8), Math.max(high, middle * 1.2)],
      y = (p: number) => 90 - (76 * ((log ? Math.log(p) : p) - bottom)) / (top - bottom);
    const path =
      line
        .map((p, i) => (i ? `H${at(p.ts).toFixed(2)}V${y(p.price).toFixed(2)}` : `M0 ${y(p.price).toFixed(2)}`))
        .join("") + "H100";
    const first = c.asks[0].at,
      before = line.filter((p) => p.ts < first).at(-1)!.price,
      far = c.asks
        .map((a) => Number(a.prices[0]))
        .reduce((a, b) => (Math.abs(Math.log(b / before)) > Math.abs(Math.log(a / before)) ? b : a));
    const label = isCrash(c) ? [middle, prices.at(-1)!] : [before, far];
    return { path, x: at, start: at(first), log, ends: [from, to], label: label.map((p) => said(p / unit, c.unit)) };
  }, [c]);
  const shown = answers ? c.asks.filter((a) => x(a.at) <= part * WIDE + 1e-6).length : 0,
    s = answers && sumUp(c.asks, answers),
    over = !!answers && part >= 1,
    crash = isCrash(c);
  const lane = (locked: boolean) => {
    const good = (i: number) => (locked ? answers![i].refused !== crash : crash);
    return (
      <Squares
        n={c.asks.length}
        shown={shown}
        good={good}
        label={
          !over
            ? "Not run yet"
            : locked
              ? `${int(s!.refused)} of ${thing(c, s!.n)} refused`
              : `${int(s!.n)} of ${thing(c, s!.n)} paid`
        }
      />
    );
  };
  const result =
    !s || !over
      ? null
      : crash
        ? { open: "Lent", ours: `${int(s.refused)} refused`, bad: true }
        : {
            open: "Paid",
            ours: s.verdict === "paid" ? "Paid" : inPart(s) ? "Mostly refused" : "Refused",
            bad: s.verdict === "paid",
          };
  return (
    <>
      <figure className="history">
        <figcaption>
          <strong>
            {c.asset}: {label[0]} → {label[1]}
          </strong>
          <span>What the lender's price source said{log && ". Each step up is a multiple"}</span>
        </figcaption>
        <div className="plot">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path className="faint" d={path} />
            <path d={path} style={{ clipPath: `inset(0 ${100 - (part >= 1 ? 100 : part * WIDE)}% 0 0)` }} />
          </svg>
          {!crash && (
            <div className="split-line" style={{ left: `${start}%` }}>
              <i className={start > 50 ? "flip" : undefined}>The theft starts</i>
            </div>
          )}
        </div>
        <p className="ends">
          <span>
            {date(ends[0])}, {clock(ends[0]).slice(0, 5)} UTC
          </span>
          <span>
            {date(ends[1]) !== date(ends[0]) && `${date(ends[1])}, `}
            {clock(ends[1]).slice(0, 5)}
          </span>
        </p>
      </figure>
      <table className="duel">
        <thead>
          <tr>
            <th scope="col">Pool without a lock</th>
            <th scope="col">With our lock</th>
          </tr>
        </thead>
        <tbody>
          <tr className="got">
            <td>
              <strong className={`amount ${result ? (crash ? "good" : "bad") : "muted"}`}>{result?.open ?? "?"}</strong>
              <span>
                {!result
                  ? "Not run yet"
                  : crash
                    ? `${thing(c, s!.n)}, no questions`
                    : c.reads
                      ? `It believed the price ${s!.n === 1 ? "once" : `${int(s!.n)} times`}`
                      : `It paid ${thing(c, s!.n)}`}
              </span>
            </td>
            <td>
              <strong className={`amount ${result ? (result.bad ? "bad" : "good") : "muted"}`}>
                {result?.ours ?? "?"}
              </strong>
              <span>
                {result
                  ? crash
                    ? `${int(s!.n - s!.refused)} lent`
                    : `${int(s!.refused)} of ${thing(c, s!.n)} refused`
                  : "Not run yet"}
              </span>
            </td>
          </tr>
          <tr>
            <td>{lane(false)}</td>
            <td>{lane(true)}</td>
          </tr>
        </tbody>
      </table>
    </>
  );
}

/** One square for each question, in the order of time. */
function Squares({ n, shown, good, label }: { n: number; shown: number; good: (i: number) => boolean; label: string }) {
  const across = n <= 30 ? Math.min(n, 7) : n <= 250 ? 20 : 40,
    d = { wait: "", good: "", bad: "" };
  for (let i = 0; i < n; i++)
    d[i >= shown ? "wait" : good(i) ? "good" : "bad"] += `M${i % across} ${Math.floor(i / across)}h.8v.8h-.8z`;
  return (
    <svg
      className="squares"
      role="img"
      aria-label={label}
      viewBox={`0 0 ${across} ${Math.ceil(n / across)}`}
      style={{ maxWidth: `${Math.min(across * 1.6, 16)}rem` }}
    >
      <path className="wait" d={d.wait} />
      <path className="good" d={d.good} />
      <path className="bad" d={d.bad} />
    </svg>
  );
}
