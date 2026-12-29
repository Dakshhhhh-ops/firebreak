// The quick test for somebody who plans a pool: pick how it reads its prices, and see what a lie would take and whom the check turns away.
import { type ReactNode, useEffect, useRef, useState } from "react";
import choiceJson from "../generated/choice.json";
import planJson from "../generated/plan.json";
import thresholdsJson from "../generated/thresholds.json";
import { recommendedRefDev } from "../../../sdk/src/policy";
import type { Thresholds } from "../lib/data";
import { finish } from "../lib/done";
import { count, date, int, short, usd, usdShort } from "../lib/format";
import {
  type Answer,
  CLIMB,
  EVERY,
  EVERY_CLIMB,
  type Kind,
  L_FACTOR,
  LIMITS,
  type Lied,
  LONGEST,
  type Setup,
  USES,
} from "../lib/plan";
import { type PlanData, settingsFile } from "../lib/plan-data";
import type { Question } from "../lib/plan.worker";
import { PageHead } from "../PageHead";
import { Missing, Section, Table } from "../ui";

const data = planJson as PlanData | null,
  thresholds = thresholdsJson as unknown as Thresholds | null;
/** Two of three sources wrong for two hours, from eval/compare. */
const two = (choiceJson as Record<string, Record<string, { left: number }>> | null)?.two;
const DOCS = "https://github.com/Dakshhhhh-ops/firebreak/blob/main/";
export const KINDS: Record<Kind, [name: string, does: string]> = {
  one: ["One source", "The pool takes whatever this source says last."],
  jump: [
    "One source with a jump limit",
    "No price if it is older than 15 minutes, or too far from the price before it.",
  ],
  three: [
    "Median of three sources",
    "The pool gets the first price that another source agrees with. If no two agree, it gets none. A price counts for 10 minutes.",
  ],
  lock: [
    "One source plus our lock",
    "Before each loan our lock compares the price with its last 19 prices and with a second source.",
  ],
  lock2: ["Two sources plus our lock", "The same, and the lock asks two more sources. One that agrees is enough."],
};
const ORDER = Object.keys(KINDS) as Kind[];
const LIMIT: Partial<Record<Kind, { label: string; min: number; max: number; step: number }>> = {
  jump: { label: "Largest jump, %", min: 1, max: 99, step: 1 },
  three: { label: "How far two may differ, %", min: 0.1, max: 50, step: 0.1 },
  lock: { label: "Largest distance from normal, %", min: 1, max: 30, step: 0.1 },
  lock2: { label: "Largest distance from normal, %", min: 1, max: 30, step: 0.1 },
};
const FACTOR = { min: 10, max: 98, step: 1 };

interface Form {
  coll: string;
  debt: string;
  c_factor: number;
  kind: Kind;
  limit: number;
}
const form = (coll: string, c_factor: number, kind: Kind): Form => ({
  coll,
  debt: "USDC",
  c_factor,
  kind,
  limit: LIMITS[kind],
});
export const EXAMPLES: [string, Form][] = [
  ["Dollar token, one source", form("PYUSD", 90, "one")],
  ["Volatile token, jump limit", form("XRP", 70, "jump")],
  ["Euro token, three sources", form("EURC", 90, "three")],
  ["Bitcoin token, our lock", form("SolvBTC", 75, "lock")],
];

/** The largest limit at which a lie that stays inside it doesn't pay, in percent. */
export const widest = (c_factor: number) => Math.floor((1e6 / (c_factor * L_FACTOR) - 100) * 10) / 10;
/** Some tokens have no name, only an address. */
const listed = (names: string[]) => names.map((n) => (n.length > 20 ? short(n) : n)).join(", ");
const minutes = (rounds: number) => (rounds - 1) * 5;
/** Of 1,000 people. Never more exact than that. */
export function ofThousand(refused: number, moments: number) {
  const n = Math.round((1000 * refused) / moments);
  return { n, words: n < 1 ? "under 1" : `about ${int(n)}`, pct: n < 1 ? "<0.1%" : `${n / 10}%` };
}
/** What the largest lie takes, how long it has to last, and a smaller one that works sooner. */
export function worst(lied: Lied[]) {
  const top = lied.at(-1);
  return (
    top && {
      ...top,
      sooner: lied.filter((l) => l.rounds < top.rounds).sort((a, b) => a.rounds - b.rounds || b.per100 - a.per100)[0],
    }
  );
}

/** Honest people whom a setup turns away if they borrow `use` percent of their limit. */
const refusedAt = ({ honest }: Answer, use: number) => ofThousand(honest.refused[USES.indexOf(use)], honest.moments);
/** Where we suggest that an app stops. */
const STOP = 95;

/** One recommendation. It says so if our lock isn't needed. */
export function advice(
  s: Setup,
  all: Partial<Record<Kind, Answer>>,
  use: number,
): { title: string; body: ReactNode } | null {
  const mine = all[s.kind],
    three = all.three;
  if (!mine || !three) return null;
  // One lying source gets past the lock only up to its distance from the second source.
  const lock = s.kind.startsWith("lock"),
    reach = lock ? recommendedRefDev(Math.round(s.limit * 100)) / 100 : s.limit;
  const max = widest(s.c_factor),
    after = mine.all.at(-1)?.rounds,
    honest = refusedAt(three, use);
  const alone = "Our lock is not audited, and no pool uses it.";
  if (s.kind !== "one" && reach > max)
    return {
      title: `Make the limit tighter, or lower the collateral factor`,
      body: (
        <p>
          At a collateral factor of {s.c_factor}%, a lie can stay inside your limit of {s.limit}% and still pay. Keep
          the limit at {max}% or less.
          {s.kind !== "three" &&
            " And read a median of three sources first: against one liar it does as much as our lock."}
          {!lock && " You don't need our lock for this."}
        </p>
      ),
    };
  if (s.kind === "three")
    return {
      title: "Keep this. You don't need our lock",
      body: (
        <>
          <p>One lying source gets nothing here, and honest people hardly notice.</p>
          <p>
            Check one thing: do two of your sources copy each other, or read the same exchange? Then one lie makes two
            of them wrong, and two are enough. Only if you fear that is our lock worth a look. {alone}
          </p>
        </>
      ),
    };
  if (s.kind === "one" || s.kind === "jump")
    return {
      title: "Read three sources instead of one, and think about two that lie at once",
      body: (
        <>
          <p>
            {mine.one.length > 0 &&
              `Here one lying source gets a thief ${usd(worst(mine.one)!.per100)} for each $100. `}
            A median of three follows two sources that lie together. That is where our lock helps
            {two && (
              <>
                : in our simulation of two such hours, a pool lost {usdShort(two.three.left)} with such a median and{" "}
                {usdShort(two.lock.left)} with our earlier lock
              </>
            )}
            . {alone}
          </p>
          <p>
            <strong>Against one lying source you don't need our lock.</strong> A median of three is cheaper: that source
            gets nothing, {honest.words} of 1,000 honest people would be refused, and your app doesn't have to change.
          </p>
          <p>
            The three have to be independent. If you find only two,{" "}
            <a href={`${DOCS}docs/WHY-NOT-A-FEED.md`}>a feed that goes silent when they differ</a> stops one liar too.
          </p>
        </>
      ),
    };
  return {
    title: "Start with a median of three sources. It may be all you need",
    body: (
      <>
        <p>Against one lying source it does as much as our lock, and your app doesn't have to change.</p>
        <p>
          Our lock adds something when every source lies at once
          {after
            ? `: the lie has to last ${after} prices in a row instead of ${all.three!.all.at(-1)?.rounds ?? 1}`
            : ""}
          . It turns away honest people who borrow all of their limit: {refusedAt(mine, 100).words} of 1,000. At {STOP}%
          it is {refusedAt(mine, STOP).words}, so let your app stop there. Every app has to send its loans through the
          lock. {alone}
        </p>
      </>
    ),
  };
}

/** "#/plan/three" opens the page with the example that reads its prices that way. */
export function Plan({ arg = "" }: { arg?: string }) {
  const [f, setForm] = useState<Form>((EXAMPLES.find(([, x]) => x.kind === arg) ?? EXAMPLES[0])[1]);
  const [done, setDone] = useState<{ of: string; answers: Partial<Record<Kind, Answer>>; secs?: number }>({
    of: "",
    answers: {},
  });
  const [use, setUse] = useState(STOP);
  const [error, setError] = useState<string | null>(null);
  // Counts what the visitor asked for. The example that runs by itself at the start is not theirs.
  const [attempt, setAttempt] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const coll = data?.assets.find((a) => a.name === f.coll),
    debt = data?.assets.find((a) => a.name === f.debt) ?? null,
    key = JSON.stringify(f);

  useEffect(() => {
    if (!data || !thresholds || !coll) return;
    setError(null);
    const l = LIMIT[f.kind],
      bad = !(f.c_factor >= FACTOR.min && f.c_factor <= FACTOR.max && Number.isInteger(f.c_factor))
        ? `The collateral factor has to be a whole number from ${FACTOR.min} to ${FACTOR.max}.`
        : l && !(f.limit >= l.min && f.limit <= l.max && (l.step < 1 || Number.isInteger(f.limit)))
          ? `The limit has to be ${l.step < 1 ? "a" : "a whole"} number from ${l.min} to ${l.max}.`
          : null;
    setProblem(bad);
    if (bad) return;
    const kinds = [f.kind, ...ORDER.filter((k) => k !== f.kind)],
      started = performance.now(),
      at = `${import.meta.env.BASE_URL}history/`;
    let worker: Worker | undefined;
    // Somebody who types 75 doesn't want an answer for 7.
    const wait = setTimeout(() => {
      worker = new Worker(new URL("../lib/plan.worker.ts", import.meta.url), { type: "module" });
      const answers: Partial<Record<Kind, Answer>> = {};
      worker.onmessage = ({ data: m }: MessageEvent<{ answer?: Answer; error?: string }>) => {
        if (!m.answer) return setError(m.error ?? "no answer");
        answers[m.answer.kind] = m.answer;
        const all = Object.keys(answers).length === kinds.length;
        setDone({ of: key, answers: { ...answers }, secs: all ? (performance.now() - started) / 1000 : undefined });
        if (!all) return;
        worker?.terminate();
        if (attempt) finish("plan", inShort(f, answers[f.kind]!));
      };
      worker.onerror = (e) => setError(e.message || "the calculation didn't start");
      worker.postMessage({
        setups: kinds.map((kind) => ({ kind, c_factor: f.c_factor, limit: kind === f.kind ? f.limit : LIMITS[kind] })),
        policy: { ...thresholds.policy, ref_max_dev_bps: 0, require_ref: false },
        rounds: at + data.rounds.file,
        coll: at + coll.file,
        debt: debt && at + debt.file,
      } satisfies Question);
    }, 250);
    return () => {
      clearTimeout(wait);
      worker?.terminate();
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` is the whole form as text, and the prices never change
  }, [key, attempt]);

  if (!data || !thresholds)
    return <Missing file="crates/backfill/data">The price history or the thresholds are missing.</Missing>;
  const ask = (x: Form) => {
    setForm(x);
    setAttempt(attempt + 1);
  };
  const set = (news: Partial<Form>) => ask({ ...f, ...news }),
    limit = LIMIT[f.kind];
  const mine = done.answers[f.kind],
    fresh = done.of === key && !problem;
  const names = data.assets.map((a) => a.name);
  return (
    <div className="plan">
      <PageHead tool="plan" context="Simulated, on recorded prices">
        <h1>Test your pool before you open it</h1>
        <p className="lede">
          A lending pool can never change its price source later. Pick your settings and see what a thief gets when that
          source lies. Every loan and every lie here is simulated, on real prices. No wallet, nothing to install.
        </p>
      </PageHead>
      <form className="controls" onSubmit={(e) => e.preventDefault()}>
        <div className="picks actions grow">
          <span id="examples">Take an example, all invented, or set your own:</span>
          {EXAMPLES.map(([name, x]) => (
            <button type="button" key={name} aria-pressed={JSON.stringify(x) === key} onClick={() => ask(x)}>
              {name}
            </button>
          ))}
        </div>
        <label>
          Collateral
          <select
            value={f.coll}
            onChange={(e) => set({ coll: e.target.value, ...(e.target.value === f.debt && { debt: "USDC" }) })}
          >
            {names.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label>
          What is lent
          <select value={f.debt} onChange={(e) => set({ debt: e.target.value })}>
            {["USDC", ...names.filter((n) => n !== f.coll)].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <Percent
          label="Collateral factor, %"
          value={f.c_factor}
          {...FACTOR}
          onChange={(c_factor) => set({ c_factor })}
        />
        <label>
          How the pool reads prices
          <select
            value={f.kind}
            aria-describedby="does"
            onChange={(e) => {
              const kind = e.target.value as Kind;
              set({ kind, limit: LIMITS[kind] });
            }}
          >
            {ORDER.map((k) => (
              <option key={k} value={k}>
                {KINDS[k][0]}
              </option>
            ))}
          </select>
        </label>
        {limit && <Percent key={f.kind} value={f.limit} {...limit} onChange={(limit) => set({ limit })} />}
        <label>
          How much of their limit people borrow
          <select value={use} onChange={(e) => setUse(Number(e.target.value))}>
            {USES.map((u) => (
              <option key={u} value={u}>
                {u}%{u === STOP && " (stop your app here)"}
              </option>
            ))}
          </select>
        </label>
        <p id="does" className="muted grow">
          {KINDS[f.kind][1]}
        </p>
      </form>
      <p className="muted open-pool">
        Your pool is already open? This page tests a plan before that. For a pool that exists,{" "}
        <a href="#/check">Check a pool</a> drafts a private trial.
      </p>
      {problem && (
        <p className="missing" role="alert">
          {problem}
        </p>
      )}
      {error && (
        <div className="missing" role="alert">
          <p>
            <strong>The test didn't run.</strong> The prices didn't load, or this browser can't calculate in the
            background.
          </p>
          <p className="mono">{error}</p>
          <button onClick={() => setAttempt(attempt + 1)}>Try again</button>
        </div>
      )}
      <p className="sr" role="status">
        {fresh && done.secs ? `Done. ${inOneSentence(mine!, use)}` : error || problem ? "" : "Calculating"}
      </p>
      {!mine && !error && <p className="loading">Playing the lies…</p>}
      {mine && (
        <div aria-busy={!fresh} className={fresh ? undefined : "busy"}>
          <Results f={f} mine={mine} answers={done.answers} use={use} />
        </div>
      )}
      <Limits kind={f.kind} climb={fresh ? mine?.climb : undefined} />
      {coll && !problem && <Settings file={settingsFile(f, coll, debt)} lock={f.kind.startsWith("lock")} />}
      <Section id="how" title="How we calculate">
        <p>
          The prices are Reflector's, from its feed of Stellar's own exchange, which counts in USDC: one every five
          minutes
          {mine && (
            <>
              , {int(mine.honest.moments)} moments from {date(mine.honest.from)} to {date(mine.honest.to)}
            </>
          )}
          . In wilder weeks every check refuses more people.
        </p>
        <ul className="plain">
          <li>
            <strong>Lies:</strong> {mine ? `${int(mine.lies)} for each way to read prices, ` : ""}begun at every {EVERY}
            th moment, from 1.05 to 100 times the real price, for up to {LONGEST} prices in a row. The source that the
            pool reads lies alone, then all of them together. We show the middle result.
          </li>
          <li>
            <strong>Honest people:</strong> one loan at every moment, of{" "}
            {USES.join("%, ").replace(/, (\d+)$/, " and $1")}% of what Blend allows.
          </li>
          <li>
            <strong>The other sources are made up.</strong> While they are honest they say the same as the real one.
            Yours will differ a little, so a median or a lock will refuse a few more people than here.
          </li>
          <li>
            <strong>A dollar of debt counts {L_FACTOR}%</strong> (Blend's l_factor). You can change it in the settings
            file.
          </li>
          <li>
            <strong>The arithmetic</strong> is the contracts' own, written again for the browser.{" "}
            <a href={`${DOCS}packages/web/src/lib/plan.test.ts`}>A test</a> compares it with results of the Rust code.
          </li>
          <li>
            <strong>The first three ways are kinds, not anybody's product.</strong> Yours may do more or less.
          </li>
        </ul>
        <details>
          <summary>Why isn't my token in the list?</summary>
          <p>
            We offer the {data.assets.length} tokens whose recorded prices on this feed are good enough to judge a price
            by its own past (<a href={`${DOCS}eval/README.md#which-assets-the-rule-fits`}>how we chose</a>).
          </p>
          <p>
            <strong>Often no fresh price:</strong> {listed(data.others.silent)}.
          </p>
          <p>
            <strong>The price moves too suddenly for that:</strong> {listed(data.others.jumps)}.
          </p>
          <p>
            Any other token isn't in our records.
            {data.thorough && " The thorough test above takes every token, because it uses prices of its own."}
          </p>
        </details>
      </Section>
      <Section id="after" title="See the lock at work">
        <p>
          Open a pool on the test network with our lock in charge, and try to rob it. Do that whatever our advice above
          says: you may not need the lock. That pool uses our own settings, not the ones you picked here.
        </p>
        <p>
          <a className="button next" href="#/open">
            Next: open a pool with the lock
          </a>
        </p>
      </Section>
    </div>
  );
}

/** A number that can be half typed. Only a number goes to the page. */
function Percent({
  label,
  value,
  onChange,
  ...range
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (n: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    if (Number(text) !== value && !Number.isNaN(value)) setText(String(value));
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a value from outside replaces the text, what the visitor types does not
  }, [value]);
  return (
    <label>
      {label}
      <input
        type="number"
        inputMode="decimal"
        {...range}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(e.target.value === "" ? NaN : Number(e.target.value));
        }}
      />
    </label>
  );
}

const lasts = (rounds: number) =>
  rounds === 1
    ? "One false price is enough."
    : `It takes ${rounds} false prices in a row, ${minutes(rounds)} minutes from the first to the last.`;
const inOneSentence = (a: Answer, use: number) => {
  const [one, all] = [worst(a.one), worst(a.all)],
    { words } = refusedAt(a, use);
  return `If one source lies, a thief gets ${usd(one?.per100 ?? 0)} for each $100 of collateral. If every source lies, ${usd(all?.per100 ?? 0)}. Honest people refused at ${use}% of their limit: ${words} of 1,000. All simulated.`;
};
/** For the list of what a visitor has finished. */
export const inShort = (f: Pick<Form, "coll" | "kind">, a: Answer) => {
  const [one, all] = [worst(a.one), worst(a.all)].map((w) => usd(w?.per100 ?? 0));
  return `${f.coll}, ${KINDS[f.kind][0].toLowerCase()}: one lying source gets ${one} for each $100 of collateral, all together ${all}. Simulated.`;
};
const HOLDS: Record<Kind, string> = {
  one: "",
  jump: "The price is refused.",
  three: "The two others outvote it. The pool goes on lending at the real price.",
  lock: "The two sources disagree, so nobody can borrow until they agree again.",
  lock2: "It agrees with no other source, so nobody can borrow until it does.",
};

function Lie({ title, lied, kind, all }: { title: string; lied: Lied[]; kind: Kind; all?: true }) {
  const w = worst(lied);
  return (
    <div>
      <dt>{title}</dt>
      <dd>
        <strong className={w ? "bad" : "good"}>{usd(w?.per100 ?? 0)}</strong>
        <b>{w ? "for each $100 of collateral" : "stolen"}, simulated</b>
        {w ? (
          <p>
            {lasts(w.rounds)}
            {w.least < w.rounds && ` At some moments, after the feed had skipped a round, ${w.least} were enough.`}
            {all && kind === "three" && " Two lying sources are enough."}
          </p>
        ) : (
          <p>{HOLDS[kind]}</p>
        )}
        {w?.sooner && (
          <p>
            A smaller lie works sooner: {w.sooner.rounds === 1 ? "one price" : `${w.sooner.rounds} prices`}{" "}
            {Math.round((w.sooner.factor - 1) * 100)}% too high {w.sooner.rounds === 1 ? "pays" : "pay"}{" "}
            {usd(w.sooner.per100)}.
          </p>
        )}
      </dd>
    </div>
  );
}

function Results({
  f,
  mine,
  answers,
  use,
}: {
  f: Form;
  mine: Answer;
  answers: Partial<Record<Kind, Answer>>;
  use: number;
}) {
  const { big } = data!,
    at = refusedAt(mine, use),
    full = refusedAt(mine, 100),
    tip = advice(f, answers, use);
  const cell = (lied: Lied[]) => {
    const w = worst(lied);
    return w ? (
      <span>
        <strong className="bad">{usd(w.per100)}</strong> after {count(w.rounds, "price")}
      </span>
    ) : (
      <strong className="good">$0</strong>
    );
  };
  return (
    <>
      <section className="play" aria-labelledby="result">
        <h2 id="result">What a thief gets, and whom your pool turns away</h2>
        <dl className="outcome">
          <Lie title="If one source lies" lied={mine.one} kind={f.kind} />
          <Lie title="If every source lies" lied={mine.all} kind={f.kind} all />
          <div>
            <dt>Honest people refused</dt>
            <dd>
              <strong>{at.pct}</strong>
              <b>{at.words} of 1,000, simulated</b>
              <p>
                {use < 100 ? (
                  <>
                    For people who borrow {use}% of their limit. If they borrow all of it: {full.pct}, {full.words} of
                    1,000.
                  </>
                ) : (
                  "For people who borrow all of their limit."
                )}
              </p>
              {f.kind.startsWith("lock") && (
                <p>
                  So let your app stop at {STOP}% of the limit.
                  {use === STOP ? "" : ` There it is ${refusedAt(mine, STOP).pct}.`}
                </p>
              )}
            </dd>
          </div>
        </dl>
        {tip && (
          <div className="answer-box held">
            <p className="muted">Our advice</p>
            <h3>{tip.title}</h3>
            {tip.body}
          </div>
        )}
      </section>
      <Section
        id="ways"
        title="The same pool, read in other ways"
        note={
          <p>
            What a thief gets for each $100 of {f.coll}, and how many false prices in a row it takes. Then how many of
            1,000 honest people are refused, by how much of their limit they borrow. Simulated.
          </p>
        }
      >
        <Table label="Five ways to read a price, compared" stack>
          <thead>
            <tr>
              <th scope="col">How the pool reads prices</th>
              <th scope="col">One source lies</th>
              <th scope="col">Every source lies</th>
              {USES.map((u) => (
                <th scope="col" key={u}>
                  Refused at {u}%
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ORDER.map((k) => {
              const a = answers[k],
                yours = k === f.kind,
                l = yours ? f.limit : LIMITS[k];
              return (
                <tr key={k} aria-current={yours ? "true" : undefined}>
                  <td className="lead">
                    {KINDS[k][0]}
                    {l > 0 && `, ${l}%`}
                    {yours && (
                      <>
                        {" "}
                        <span className="tag rejected">Yours</span>
                      </>
                    )}
                  </td>
                  {a ? (
                    <>
                      <td data-l="One lies">{cell(a.one)}</td>
                      <td data-l="Every one lies">{cell(a.all)}</td>
                      {USES.map((u) => (
                        <td key={u} data-l={`Refused at ${u}%`}>
                          {refusedAt(a, u).words}
                        </td>
                      ))}
                    </>
                  ) : (
                    <td colSpan={2 + USES.length} className="muted">
                      Calculating…
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </Table>
        <p className="muted">The last two rows differ only while a source is silent. We don't play that.</p>
        <p>
          These 90 days were quiet. Our big count covers all 13 months that we recorded: {int(big.loans[0].all.loans)}{" "}
          simulated loans of each size, on {big.histories} price histories, at our own setting of {LIMITS.lock}%. There
          our lock refused {long("all")} of their limit.
        </p>
        <p>
          On the {data!.assets.length} tokens of this page alone it was {long("here")}. The other tokens have more gaps
          and jumps in their prices.
        </p>
      </Section>
    </>
  );
}

/** The big count of eval/big-tests, for people who borrow this much of their limit. */
const long = (of: "all" | "here") =>
  data!.big.loans
    .map((l) => `${ofThousand(l[of].refused, l[of].loans).pct} at ${l.size}%`)
    .join(", ")
    .replace(/, ([^,]*)$/, " and $1");

function Limits({ kind, climb }: { kind: Kind; climb?: number | null }) {
  const hours = climb && Math.round((climb * 5) / 6) / 10,
    lock = kind.startsWith("lock");
  return (
    <Section id="open" title="What this setup doesn't cover">
      <dl className="limits">
        <div>
          <dt>A slow climb</dt>
          <dd>
            {climb === undefined
              ? ""
              : hours
                ? `If every source climbs ${CLIMB}% every five minutes, the pool lends too much after about ${hours} hours (simulated, from every ${int(EVERY_CLIMB)}th moment).`
                : `If every source climbs ${CLIMB}% every five minutes, this setup held for a day (simulated). A slower climb can still get through.`}{" "}
            Somebody has to watch the price.
          </dd>
        </div>
        <div>
          <dt>Liquidations</dt>
          <dd>
            A false low price can sell off the loan of an honest person. This test plays new loans only
            {lock
              ? ". At our lock, liquidators who fill and repay in one request go through; one who keeps the debt goes through only in a real crash, when every second source agrees, and only if the debt is covered at the worst recent prices"
              : ""}
            .
          </dd>
        </div>
        <div>
          <dt>A token without a price for a day</dt>
          <dd>
            {kind === "one" || lock
              ? "The pool itself goes on with the last price for up to a day, however far the real one has moved. "
              : "Your check hides an old price. "}
            {lock ? "Our lock lends nothing until there are enough new prices. " : ""}
            {kind === "one"
              ? "After that nobody can borrow or be liquidated."
              : "Without a price nobody can borrow, and a bad loan can't be liquidated."}
          </dd>
        </div>
        <div>
          <dt>Nobody who buys at that price</dt>
          <dd>
            A price can be right and still be good for a few dollars only. If a loan goes bad, somebody has to buy the
            collateral. Look at how much is on offer before you set your supply cap.
          </dd>
        </div>
      </dl>
    </Section>
  );
}

const NAME = "my-pool.json",
  COMMAND = `git clone https://github.com/Dakshhhhh-ops/firebreak\ncd firebreak\nnpm ci --prefix packages/sdk\nnode scripts/pool-test.ts ${NAME}`;
const LINES = `- uses: actions/checkout@v4\n- uses: Dakshhhhh-ops/firebreak@main\n  with: { settings: ${NAME} }`;
function Settings({ file, lock }: { file: object; lock: boolean }) {
  const json = JSON.stringify(file, null, 2);
  return (
    <Section
      id="next"
      {...(data!.thorough
        ? {
            title: "Next: the thorough test",
            note: (
              <p>
                It opens a copy of your pool on Stellar's test network and plays false prices against it. Free, no
                wallet.
              </p>
            ),
          }
        : {
            title: "Take your settings with you",
            note: (
              <p>
                As a file for our thorough test, which we haven't published yet. It will open a copy of your pool on
                Stellar's test network and play false prices against it.
              </p>
            ),
          })}
    >
      {data!.thorough ? (
        <ol className="steps">
          <li>
            Save your settings as <code>{NAME}</code> in the folder <code>firebreak</code>, which the first line below
            makes. The amounts and rates in it are ours, so put in your own.
          </li>
          <li>
            Run the test. <a href={`${DOCS}docs/TEST-YOUR-POOL.md`}>What it does, and what it can't tell you</a>
          </li>
        </ol>
      ) : (
        <p>The amounts and rates in it are ours, so put in your own.</p>
      )}
      <div className="actions">
        <Copy text={`${json}\n`}>Copy these settings</Copy>
        {data!.thorough && <Copy text={COMMAND}>Copy the command</Copy>}
      </div>
      {data!.thorough && (
        <pre tabIndex={0} role="region" aria-label="The command">
          {COMMAND}
        </pre>
      )}
      {data!.thorough && (
        <>
          <h3>Check it on every pull request</h3>
          <p>
            Three lines in your own repository on GitHub, under <code>steps:</code> of a workflow that runs on{" "}
            <code>pull_request</code>. The check turns red when your settings would let a thief drain the pool because
            one price source is old or lies. It is simulated and takes under a minute. You can set the limits, and
            switch on the real run on the test network. Nobody outside our project uses it yet.{" "}
            <a href={`${DOCS}docs/TEST-YOUR-POOL.md#check-it-on-every-pull-request`}>How it decides</a>
          </p>
          <pre tabIndex={0} role="region" aria-label="The lines for GitHub">
            {LINES}
          </pre>
          <div className="actions">
            <Copy text={`${LINES}\n`}>Copy the three lines</Copy>
          </div>
        </>
      )}
      <details>
        <summary>Show the settings</summary>
        {!lock && (
          <p>
            The test opens your pool twice, without our lock and with it. The parts <code>second_prices</code>,{" "}
            <code>price_rule</code> and <code>hourly_ceiling</code> are only for the second one.
          </p>
        )}
        <pre tabIndex={0} role="region" aria-label="The settings">
          {json}
        </pre>
      </details>
    </Section>
  );
}
function Copy({ text, children }: { text: string; children: string }) {
  const [said, setSaid] = useState(""),
    timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    setSaid("");
    return () => clearTimeout(timer.current);
  }, [text]);
  const copy = async () => {
    setSaid(
      await navigator.clipboard.writeText(text).then(
        () => "Copied",
        () => "Your browser didn't allow it. Select the text below.",
      ),
    );
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaid(""), 4000);
  };
  return (
    <>
      <button type="button" onClick={copy}>
        {children}
      </button>
      <span role="status">{said}</span>
    </>
  );
}
