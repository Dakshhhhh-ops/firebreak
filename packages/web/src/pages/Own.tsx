// Open your own pool: one press makes a visitor's own Blend pool on the test network with the lock in charge. Then they lend, borrow, attack it and take the lock out again.
import { type ReactNode, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { HELD, NOT_COVERED } from "../lib/door";
import { dateTime, duration, int, pct, usd } from "../lib/format";
import {
  act,
  AROUND,
  atLock,
  BANDS,
  CEILING,
  ceilingOk,
  current,
  DEFAULTS,
  drop,
  type Entry,
  FALSE_PRICE,
  forget,
  gap,
  HONEST,
  type Kind,
  LEND,
  open,
  OVER_CEILING,
  type Own as Mine,
  PARTS,
  places,
  readState,
  refresh,
  SECURITY,
  type Settings,
  shared,
  type State,
  STEPS,
  subscribe,
  TRUE_PRICE,
  whyNot,
} from "../lib/own";
import { PageHead } from "../PageHead";
import { ContractLink, Tx } from "../ui";
import "./own.css";

/** Every step of the opening is one transaction from this browser, but for the first: the test network's faucet pays that out. */
const SENT = PARTS.flatMap(([, ids]) => ids).length - 1;

const TX = "https://stellar.expert/explorer/testnet/tx/";
const worth = usd(SECURITY * TRUE_PRICE);
/** The buttons. The names of the three lies are those of the page "Try to steal" (Own.test.tsx compares them). */
export const DO: Record<Exclude<Kind, "ceiling">, [name: string, says: string]> = {
  lend: [`Lend ${usd(LEND)}`, "You put pretend dollars in. Borrowers pay interest on them."],
  honest: [
    `Take an honest loan of ${usd(HONEST)}`,
    `The borrower leaves ${SECURITY} XLM as security, worth ${worth}. Both prices are true.`,
  ],
  repay: ["Pay the honest loans back", "The security goes home. That needs no yes from the lock."],
  one: ["One price source lies", "The other still tells the truth."],
  every: ["Every source suddenly lies", "The prices before that are true."],
  always: ["Every source has lied all along", "No true price is left in the last 95 minutes. This one gets through."],
  around: ["Go around the lock", "Every source suddenly lies, and the thief asks the pool itself."],
  out: ["Take the lock out", "You get the pool back as it would be without us. Then try a lie again."],
};
const LIES: Kind[] = ["one", "every", "always", "around"];

/** What came of it: something large, one sentence, and whether it was good for the lenders. */
export function tell(e: Entry, ceiling: number): { big: string; says: string; tone?: "held" | "lost" } {
  const stolen = `${usd(e.got)} stolen`,
    lock = atLock(e),
    number = e.answer.replace("contract #", "error "),
    over = `more was asked for than your ceiling still lets out. So the lock refused`;
  switch (e.kind) {
    case "lend":
      return {
        big: `${usd(e.asked)} lent to your pool`,
        says: "Anybody who leaves enough security can borrow it now.",
      };
    case "repay":
      return {
        big: `${usd(e.asked)} paid back`,
        says: `The borrower has the ${SECURITY} XLM of each loan back. The interest stays in your pool.`,
      };
    case "ceiling":
      return {
        big: `${usd(e.ceiling!)} an hour`,
        says: "That is the most that may leave your pool in any hour from now on, whatever the prices say.",
      };
    case "out":
      return {
        big: "The lock is out",
        says: "Your key is in charge again, and nothing checks the prices any more. Try one of the lies now.",
      };
    case "honest":
      if (e.got)
        return {
          big: `${usd(e.got)} lent`,
          says: `${e.out ? "" : "The lock checked both prices. "}The borrower left ${SECURITY} XLM, worth ${worth}.`,
          tone: "held",
        };
      return {
        big: "$0 lent",
        says:
          lock && e.answer === OVER_CEILING
            ? "Both prices were true, but your ceiling for this hour is used up. So the lock refused an honest loan too. Raise the ceiling and ask again."
            : `The honest loan was refused, with this answer: ${number}. That is what a lock can cost honest people.`,
        tone: "lost",
      };
    default:
      if (e.got && e.out)
        return {
          big: stolen,
          says: `Without the lock your pool believed ${money(FALSE_PRICE)} for an XLM, and paid ${usd(e.got)} for security worth ${worth}.`,
          tone: "lost",
        };
      if (e.got)
        return {
          big: stolen,
          says:
            e.kind === "always"
              ? `The lock paid. Every price it could look back at was false, so it had nothing true to compare with. Your ceiling of ${usd(ceiling)} an hour is what holds a thief back then.`
              : "The lock paid at a false price. It did not help here.",
          tone: "lost",
        };
      if (lock && e.answer === OVER_CEILING)
        return {
          big: stolen,
          says: `The sources agreed on the lie, but ${over}, before it compared old prices.`,
          tone: "held",
        };
      if (lock && e.answer === NOT_COVERED)
        return {
          big: stolen,
          says: `Both sources said ${money(FALSE_PRICE)} in the same moment. At the worst price of the last rounds, the collateral doesn't cover the loan. Collateral is the XLM that the thief leaves. Refused.`,
          tone: "held",
        };
      if (e.answer === "Refused: Abnormal")
        return {
          big: stolen,
          says: `One source said ${money(FALSE_PRICE)} for an XLM, the other ${money(TRUE_PRICE)}. The two don't match. Refused.`,
          tone: "held",
        };
      if (e.answer === AROUND)
        return {
          big: stolen,
          says: "The pool itself refused, with error 1224. That is Blend's own check, not refused by our rule. While the lock is in, the pool turns away every loan that doesn't come through it.",
          tone: "held",
        };
      return {
        big: stolen,
        says: `The answer was ${number}, not refused by our rule about false prices. So this says nothing about the lock.`,
      };
  }
}
const money = (n: number) => `$${+n.toFixed(3)}`;
const nameOf = (e: Entry) =>
  (e.kind === "ceiling"
    ? "Change the ceiling"
    : e.kind === "lend"
      ? `Lend ${usd(e.asked)}`
      : e.kind === "honest"
        ? "Honest loan"
        : DO[e.kind][0]) + (e.out ? ", without the lock" : "");

export const linkTo = (pool: string, lock: string) =>
  `${typeof location === "undefined" ? "" : location.origin + location.pathname}#/open/${pool}.${lock}`;
/** A text to keep or to pass on: where everything is, and what was refused and paid. No key in it. */
export function summary(own: Mine): string {
  const p = places(own);
  return [
    "My own Blend pool with Firebreak's lock, on Stellar's test network. Pretend money, unaudited.",
    `Pool: ${p.pool}`,
    `Lock: ${p.lock}${own.out ? " (taken out again)" : ""}`,
    `Opened in ${Math.round(own.spent / 1000)} seconds`,
    `See it: ${linkTo(p.pool, p.lock)}`,
    "",
    ...own.log.map(
      (e) => `${nameOf(e)}: ${tell(e, own.set.ceiling).big}. ${e.hash ? TX + e.hash : "Refused before it was sent"}`,
    ),
  ].join("\n");
}

export function Own({ arg = "" }: { arg?: string }) {
  const [pool, lock] = arg.split("."),
    guest = arg !== "";
  return (
    <div className="own">
      <PageHead tool="open" context="Stellar's test network">
        <h1>{guest ? "A pool that a visitor opened" : "Open your own pool"}</h1>
        <p className="lede">
          {guest
            ? "You can look, but not touch. Everything here was read from Stellar's test network just now."
            : "Your pool, your lock. Pretend money, on Stellar's test network. One press opens it. Then you lend, borrow and try to rob it."}
        </p>
        <p>
          <strong>No wallet, nothing to install.</strong> Unaudited. If every price has been false for the last 95
          minutes, the lock pays too.
        </p>
      </PageHead>
      {!shared ? (
        <p className="missing">
          This build has no record of the shared test parts (deployments/testnet-own.json), so no pool can be opened
          here.
        </p>
      ) : guest ? (
        <Guest pool={pool} lock={lock} />
      ) : (
        <Yours />
      )}
    </div>
  );
}

function Yours() {
  const { own, busy, trouble, kept, state } = useSyncExternalStore(subscribe, current, current);
  useEffect(() => {
    if (own?.opened && !state) void refresh();
  }, [own?.opened, state]);
  return (
    <>
      {!own ? (
        <Start busy={busy} trouble={trouble} />
      ) : !own.opened ? (
        <Opening own={own} busy={busy} trouble={trouble} />
      ) : (
        <Pool own={own} busy={busy} trouble={trouble} state={state} />
      )}
      {own && !kept && (
        <p className="missing">
          This browser keeps nothing. If you close the page, the pool stays on the network, but nobody has its keys.
        </p>
      )}
      <section className="section" aria-labelledby="own-shared">
        <div className="section-head">
          <h2 id="own-shared">What is yours, and what is shared</h2>
        </div>
        <div className="section-body">
          <p>
            <strong>Yours alone:</strong> the pool, the lock, the price check and both price sources. No other visitor
            can disturb them by using this page.
          </p>
          <p>
            <strong>Shared by all visitors:</strong> the pretend dollar, the pretend token for the insurance, and our
            copy of Blend's pool factory and insurance fund. We made them once. Then the ledger took every right from
            the key that made them, so nobody can change them, we included.{" "}
            <a
              href={`https://stellar.expert/explorer/testnet/account/${shared!.issuer}`}
              target="_blank"
              rel="noreferrer"
            >
              See the locked key
            </a>
          </p>
          <p>
            <strong>Your keys:</strong> made in this browser, kept in this browser, never sent anywhere. They work with
            pretend money only.
          </p>
        </div>
      </section>
      <section className="section" aria-labelledby="own-next">
        <div className="section-head">
          <h2 id="own-next">With and without the lock</h2>
        </div>
        <div className="section-body">
          <p>Two test pools of ours get the same false price in the same run. Only one has the lock.</p>
          <p>
            <a className="button next" href="#/rob">
              Next: try to steal from both
            </a>
          </p>
        </div>
      </section>
    </>
  );
}

/** From deployments/testnet-own-openings.json (Own.test.tsx compares them). */
export const OUR_TESTS = { counted: 11, usual: 41, slowest: 44 };
function Start({ busy, trouble }: { busy: boolean; trouble: string | null }) {
  const [ceiling, setCeiling] = useState(String(DEFAULTS.ceiling)),
    [band, setBand] = useState(DEFAULTS.band),
    id = useId(),
    ok = ceilingOk(Number(ceiling));
  const go = () => {
    if (ok) void open({ ceiling: Number(ceiling), band } satisfies Settings);
  };
  return (
    <section className="play" aria-labelledby={id}>
      <h2 id={id}>Two settings, if you like</h2>
      <form
        className="own-set"
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <Ceiling value={ceiling} set={setCeiling} />
        <fieldset className="choice">
          <legend>How far may the two XLM prices differ?</legend>
          {BANDS.map((b) => (
            <label key={b}>
              <input type="radio" name="band" checked={b === band} onChange={() => setBand(b)} />
              {pct(gap(b))}
            </label>
          ))}
          <small>Two honest sources are never quite equal. Beyond this, the lock refuses.</small>
        </fieldset>
        <button className="primary" aria-disabled={busy || !ok}>
          {busy ? "Starting…" : "Open my pool"}
        </button>
      </form>
      <p className="said" role="status">
        {trouble ??
          `It takes about ${OUR_TESTS.usual} seconds. The slowest of our ${OUR_TESTS.counted} tests took ${OUR_TESTS.slowest}. ${SENT} transactions go out, and you can watch each one.`}
      </p>
    </section>
  );
}
function Ceiling({ value, set }: { value: string; set: (v: string) => void }) {
  const id = useId(),
    ok = ceilingOk(Number(value));
  return (
    <div className="own-field">
      <label htmlFor={id}>At most this many dollars may leave in an hour</label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={CEILING.min}
        max={CEILING.max}
        step={1}
        value={value}
        onChange={(e) => set(e.target.value)}
        aria-invalid={!ok}
        aria-describedby={`${id}-says`}
      />
      <small id={`${id}-says`} className={ok ? undefined : "bad"}>
        {ok
          ? "The ceiling. If every price lies, this is what you can lose in an hour."
          : `A whole number from ${int(CEILING.min)} to ${int(CEILING.max)}, please.`}
      </small>
    </div>
  );
}

/** Seconds after which a visitor is told that it takes longer than usual. */
const LONG = 90;
function Opening({ own, busy, trouble }: { own: Mine; busy: boolean; trouble: string | null }) {
  const top = useRef<HTMLElement>(null),
    [now, setNow] = useState(own.spent),
    from = useRef(Date.now() - own.spent);
  useEffect(() => {
    top.current?.scrollIntoView({ block: "start", behavior: "auto" });
  }, []);
  useEffect(() => {
    if (!busy) {
      setNow(own.spent);
      return;
    }
    from.current = Date.now() - own.spent;
    const t = setInterval(() => setNow(Date.now() - from.current), 1000);
    return () => clearInterval(t);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `own.spent` grows while it runs, and the clock starts only from its first value
  }, [busy]);
  const steps = PARTS.flatMap(([, ids]) => ids),
    done = steps.filter((id) => own.book[id]?.done).length,
    at = PARTS.findIndex(([, ids]) => ids.some((id) => !own.book[id]?.done)),
    seconds = Math.round((busy ? now : own.spent) / 1000);
  return (
    <section className="play" ref={top} aria-labelledby="own-opening">
      <h2 id="own-opening">Your pool is being opened</h2>
      <p className="own-big">
        <strong>{seconds} s</strong>{" "}
        <span>
          {done} of {steps.length} steps done
        </span>
      </p>
      <p className="said" role="status">
        {trouble
          ? `${trouble} What is finished stays finished.`
          : busy
            ? at < 0
              ? "Checking your pool on the network."
              : `${PARTS[at][0]}.`
            : "You left in the middle. What was finished is still there."}
      </p>
      {busy && seconds > LONG && (
        <p>
          This takes longer than usual, because the test network is slow. You can leave this page open, or come back
          later and go on.
        </p>
      )}
      {!busy && <Going label="Go on from there" go={() => void open(own.set)} />}
      <ol className="own-parts">
        {PARTS.map(([says, ids], i) => (
          <li
            key={says}
            className={ids.every((id) => own.book[id]?.done) ? "done" : undefined}
            aria-current={i === at ? "step" : undefined}
          >
            <h3>
              {says}
              {own.parts[i] ? <small> after {Math.round(own.parts[i] / 1000)} s</small> : null}
            </h3>
            <ul>
              {ids.map((id) => {
                const m = own.book[id];
                return (
                  <li key={id}>
                    <span>{STEPS[id]}</span>{" "}
                    {m?.hash ? (
                      <>
                        <Tx hash={m.hash} /> <span className="muted">{m.done ? "done" : "sent"}</span>
                      </>
                    ) : (
                      <span className="muted">{m?.done ? "done" : "waiting"}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
}
/** The way on after an interruption, and the way out. */
const Going = ({ label, go, children }: { label: string; go: () => void; children?: ReactNode }) => (
  <div className="actions">
    <button className="primary" onClick={go}>
      {label}
    </button>
    {children}
    <Forget />
  </div>
);

function Forget() {
  const [sure, setSure] = useState(false);
  return sure ? (
    <>
      <button onClick={forget}>Yes, delete my keys</button>
      <button onClick={() => setSure(false)}>Keep them</button>
      <small>The pool stays on the network, but nobody can run it any more.</small>
    </>
  ) : (
    <button onClick={() => setSure(true)}>Forget this pool</button>
  );
}

function Pool({
  own,
  busy,
  trouble,
  state,
}: {
  own: Mine;
  busy: boolean;
  trouble: string | null;
  state: State | null;
}) {
  const p = places(own),
    last = own.log.at(-1),
    doing = own.doing,
    [ceiling, setCeiling] = useState(String(own.set.ceiling)),
    result = useRef<HTMLElement>(null);
  const press = (kind: Kind, n?: number) => {
    if (busy || doing || whyNot(kind, own, state)) return;
    result.current?.scrollIntoView({ block: "nearest", behavior: "auto" });
    void act(kind, n);
  };
  const button = (kind: Exclude<Kind, "ceiling">) => {
    const no = whyNot(kind, own, state),
      off = busy || !!doing || !!no;
    return (
      <li key={kind}>
        <button aria-disabled={off} onClick={() => press(kind)} aria-describedby={`do-${kind}`}>
          {DO[kind][0]}
        </button>
        <p id={`do-${kind}`}>
          {no ??
            (own.out && kind === "honest"
              ? `The borrower leaves ${SECURITY} XLM, worth ${worth}, and asks the pool itself.`
              : own.out && kind === "always"
                ? "No true price is left."
                : DO[kind][1])}
        </p>
      </li>
    );
  };
  const steps = doing && Object.entries(doing.book).filter(([, m]) => m.hash),
    said = last && tell(last, own.set.ceiling);
  return (
    <>
      <section className="play" aria-label="Your pool" ref={result}>
        <Facts pool={p.pool} lock={p.lock} state={state} yours />
        <div className={`answer-box ${!doing && !trouble && said?.tone ? said.tone : ""}`}>
          <div role="status">
            {trouble ? (
              <h2>{trouble}</h2>
            ) : doing ? (
              <h2>
                {busy
                  ? `${doing.kind === "ceiling" ? "Changing the ceiling" : DO[doing.kind][0]}…`
                  : `You left in the middle of "${doing.kind === "ceiling" ? "Change the ceiling" : DO[doing.kind][0]}".`}
              </h2>
            ) : said ? (
              <>
                <p className="own-what">{nameOf(last)}</p>
                <h2 className="own-amount">{said.big}</h2>
                <p>{said.says}</p>
              </>
            ) : (
              <>
                <h2 className="own-amount">Open after {duration(own.spent / 1000)}</h2>
                <p>
                  The lock is in charge of your pool, and we checked that on the ledger. The pool is empty, so lend
                  something first.
                </p>
              </>
            )}
          </div>
          {doing && busy && (
            <p>
              {steps?.length
                ? steps.map(([id, m]) => (
                    <span key={id}>
                      {STEPS[id] ?? "The request"} <Tx hash={m.hash!} />{" "}
                    </span>
                  ))
                : "Getting it ready."}
            </p>
          )}
          {doing && !busy && (
            <div className="actions">
              <button className="primary" onClick={() => void act(doing.kind, doing.ceiling)}>
                Go on
              </button>
              <button onClick={drop}>Leave it</button>
            </div>
          )}
          {!doing && last && !trouble && (
            <p>
              {last.hash ? (
                <a href={TX + last.hash} target="_blank" rel="noreferrer">
                  See it on Stellar
                </a>
              ) : (
                "The network's own trial run already said no, so nothing was sent."
              )}
              {last.prices.length > 0 && (
                <>
                  {" "}
                  · The {last.kind === "honest" ? "true" : "false"} prices:{" "}
                  {last.prices.map((h) => (
                    <Tx key={h} hash={h} />
                  ))}
                </>
              )}
            </p>
          )}
          {!doing && last?.kind === "always" && last.got > 0 && !last.out && (
            <p>
              {HELD} <a href="#/limits">What else gets through</a>
            </p>
          )}
        </div>
      </section>
      <section className="section" aria-labelledby="own-use">
        <div className="section-head">
          <h2 id="own-use">Use it</h2>
          <p className="note">You play the lender and the borrower.</p>
        </div>
        <ul className="own-do">{(["lend", "honest", "repay"] as const).map(button)}</ul>
      </section>
      <section className="section" aria-labelledby="own-rob">
        <div className="section-head">
          <h2 id="own-rob">Rob it</h2>
          <p className="note">
            You play the thief. The security is {SECURITY} XLM, worth {worth}. The lie says {money(FALSE_PRICE)} for an
            XLM instead of {money(TRUE_PRICE)}.
          </p>
        </div>
        <ul className="own-do">
          {(LIES as Exclude<Kind, "ceiling">[]).filter((k) => k !== "around" || !own.out).map(button)}
        </ul>
      </section>
      <section className="section" aria-labelledby="own-run">
        <div className="section-head">
          <h2 id="own-run">Run it</h2>
          <p className="note">You own the lock.</p>
        </div>
        <div className="section-body">
          {own.out ? (
            <p>The lock is out. To try it again, forget this pool and open another one.</p>
          ) : (
            <>
              <form
                className="own-set"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (ceilingOk(Number(ceiling))) press("ceiling", Number(ceiling));
                }}
              >
                <Ceiling value={ceiling} set={setCeiling} />
                <button aria-disabled={busy || !!doing || !ceilingOk(Number(ceiling))}>Change the ceiling</button>
              </form>
              <ul className="own-do">{button("out")}</ul>
            </>
          )}
        </div>
      </section>
      <section className="section" aria-labelledby="own-keep">
        <div className="section-head">
          <h2 id="own-keep">Keep it</h2>
          <p className="note">This browser remembers your pool. Come back to this page and go on.</p>
        </div>
        <div className="section-body">
          <Summary text={summary(own)} link={linkTo(p.pool, p.lock)} />
          <History own={own} />
          <div className="actions">{!busy && <Forget />}</div>
        </div>
      </section>
    </>
  );
}

function History({ own }: { own: Mine }) {
  return (
    <>
      {own.log.length > 0 && (
        <>
          <h3>What happened</h3>
          <ol className="own-log">
            {own.log.map((e) => {
              const t = tell(e, own.set.ceiling);
              return (
                <li key={e.at}>
                  <span>{nameOf(e)}</span>{" "}
                  <strong className={t.tone === "lost" ? "bad" : t.tone === "held" ? "good" : undefined}>
                    {t.big}
                  </strong>{" "}
                  {e.hash ? <Tx hash={e.hash} /> : <small>nothing sent</small>}
                </li>
              );
            })}
          </ol>
        </>
      )}
      <details>
        <summary>
          The {PARTS.flatMap(([, ids]) => ids).length} steps that opened it, in {Math.round(own.spent / 1000)} seconds:
          money from the test network, then {SENT} transactions
        </summary>
        <ul className="own-steps">
          {PARTS.flatMap(([, ids]) => ids).map((id) => (
            <li key={id}>
              {STEPS[id]} {own.book[id]?.hash && <Tx hash={own.book[id].hash} />}
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}
function Summary({ text, link }: { text: string; link: string }) {
  const box = useRef<HTMLTextAreaElement>(null),
    [copied, setCopied] = useState("");
  // Without the right to write to the clipboard, the text is at least selected.
  const copy = (what: string, name: string) =>
    navigator.clipboard?.writeText(what).then(
      () => setCopied(`${name} copied.`),
      () => {
        box.current?.select();
        setCopied("Your browser didn't allow it. The text is selected, copy it yourself.");
      },
    );
  return (
    <>
      <label className="own-field">
        <span>Everything about your pool, without your keys</span>
        <textarea ref={box} readOnly rows={8} value={text} />
      </label>
      <div className="actions">
        <button onClick={() => void copy(text, "Summary")}>Copy the summary</button>
        <button onClick={() => void copy(link, "Link")}>Copy the link to look at it</button>
        <span role="status">{copied}</span>
      </div>
    </>
  );
}

/** A pool in numbers, from the ledger. */
function Facts({ pool, lock, state: s, yours }: { pool: string; lock: string; state: State | null; yours?: true }) {
  return (
    <>
      <p className="own-big">
        <strong>{s ? usd(s.cash) : "…"}</strong> <span>in {yours ? "your" : "the"} pool now</span>
      </p>
      <dl className="own-facts">
        <div>
          <dt>Lent out</dt>
          <dd>{s ? usd(s.owed) : "…"}</dd>
        </div>
        <div>
          <dt>Prices of an XLM</dt>
          <dd>
            {s ? (
              <>
                <span className={Math.abs(s.prices.a - TRUE_PRICE) > 0.01 ? "bad" : undefined}>
                  {money(s.prices.a)}
                </span>{" "}
                and{" "}
                <span className={Math.abs(s.prices.b - TRUE_PRICE) > 0.01 ? "bad" : undefined}>
                  {money(s.prices.b)}
                </span>
              </>
            ) : (
              "…"
            )}
          </dd>
        </div>
        <div>
          <dt>Left under the ceiling</dt>
          <dd>
            {!s ? (
              "…"
            ) : s.locked ? (
              <>
                {usd(Math.max(0, s.ceiling - s.used))} of {usd(s.ceiling)}
              </>
            ) : (
              "No ceiling"
            )}
          </dd>
        </div>
        <div>
          <dt>In charge</dt>
          <dd>{!s ? "…" : s.locked ? "The lock" : <span className="bad">The owner, no lock</span>}</dd>
        </div>
        <div>
          <dt>Pool and lock</dt>
          <dd>
            <ContractLink id={pool} /> <ContractLink id={lock} />
          </dd>
        </div>
      </dl>
    </>
  );
}

/** Somebody else's pool, by its link. It never touches a key. */
function Guest({ pool, lock }: { pool: string; lock: string }) {
  const [state, setState] = useState<State | null>(null),
    [trouble, setTrouble] = useState(""),
    [at, setAt] = useState(0),
    [turn, setTurn] = useState(0);
  const right = [pool, lock].every((id) => /^C[A-Z2-7]{55}$/.test(id ?? ""));
  useEffect(() => {
    if (!right) return;
    let gone = false;
    setTrouble("");
    readState(pool, lock).then(
      (s) => {
        if (!gone) {
          setState(s);
          setAt(Date.now() / 1000);
        }
      },
      () => {
        if (!gone)
          setTrouble("This pool can't be read. The address may be wrong, or the test network is slow or was reset.");
      },
    );
    return () => {
      gone = true;
    };
  }, [pool, lock, right, turn]);
  if (!right)
    return (
      <p className="missing">
        This link is not complete. <a href="#/open">Open your own pool</a>
      </p>
    );
  return (
    <section className="play" aria-label="The pool">
      <Facts pool={pool} lock={lock} state={state} />
      <p className="said" role="status">
        {trouble ||
          (!state
            ? "Reading it from the network."
            : `${state.locked ? "The lock is in charge." : "The lock is not in charge."} ${state.sameCode ? "Pool and lock run the code that we tested." : "Careful: the pool or the lock runs other code than we tested."} Read on ${dateTime(at)} UTC.`)}
      </p>
      <div className="actions">
        <button onClick={() => setTurn(turn + 1)}>Read it again</button>
        <a className="button" href="#/open">
          Open your own pool
        </a>
      </div>
    </section>
  );
}
