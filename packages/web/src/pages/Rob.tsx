// Play the thief: the visitor picks a lie, one press sends the same request to two test pools that differ only in their lock.
import { PageHead } from "../PageHead";
import { Fragment, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import alwaysJson from "../generated/always.json";
import savedJson from "../generated/robruns.json";
import visitorsJson from "../generated/visitors.json";
import worstJson from "../generated/worst.json";
import { finish, going } from "../lib/done";
import { asPair, HELD, NINE, type Lock, NOT_COVERED, type Pair, sides, worstStory } from "../lib/door";
import { type Tally, useTally } from "../lib/attacklog";
import { dateTime, int, xlm } from "../lib/format";
import { live, REPO } from "../lib/numbers";
import {
  five,
  type Lie,
  type Loan,
  moneyEarly,
  prepare,
  rob,
  type Run,
  type Shot,
  SHOTS,
  type ShotName,
} from "../lib/rob";
import { linkTo, stopsOn } from "../lib/tour";
import { ContractLink, Tx } from "../ui";
import { Dial, type Told } from "./Dial";
import { Ladder } from "./Ladder";
import { Steps } from "./Inside";
import { JudgeWallet } from "./JudgeWallet";
import { Robot } from "./Robot";
import { sudden, useWall, WallOfThieves } from "./Wall";
import type { Wall } from "../../../census/src/wall";

const pair = asPair(visitorsJson),
  always = asPair(alwaysJson),
  held = worstStory(worstJson)?.held;
/** Runs of ours, made with this page. */
export interface Saved {
  at: string;
  run: Run;
}
const saved = savedJson as Partial<Record<Lie, Saved>> | null;
export const LIES: Record<Lie, [name: string, says: string]> = {
  one: ["One price source lies", "You fake one of the two prices. The other still tells the truth."],
  all: ["Every source suddenly lies", "You fake both prices in the same moment. The prices before that are true."],
  always: [
    "Every source has lied all along",
    "These two test sources are set up to lie from the start, so no true price is left. This one gets through.",
  ],
};
const ORDER = Object.keys(LIES) as Lie[];
const SIDES: Lock[] = ["present", "new"],
  names = pair && sides(pair);

/** One finished try, in dollars. */
export interface Try {
  lie: Lie;
  got: Record<Lock, number>;
}
/** How one lie of "Play it all for me" ended. A lock without a clear answer is missing in `got`: that counts neither as refused nor as paid. */
export interface End {
  lie: Lie;
  got: Partial<Record<Lock, number>>;
}
/** `playing`: "Play it all for me" is running. `along`: its lie that beats the lock, which runs at the same time as the sudden lie in `run`. */
/** `played`: what the two lies of "Play it all for me" came to, there as soon as both have their answers. */
interface Visit {
  lie: Lie;
  run: Run | null;
  along?: Run | null;
  since: number;
  tries: Try[];
  playing?: boolean;
  played?: End[];
  /** The button "Five bad calls": running, and what each call came to. */
  firing?: boolean;
  shots?: Partial<Record<ShotName, Shot | "asking">>;
}
/** Outlives the page: whoever looks elsewhere in the middle of a run finds it here again, and the score too. Gone on reload. */
let visit: Visit = { lie: "all", run: null, since: 0, tries: [] };
const watching = new Set<() => void>();
const set = (news: Partial<Visit>) => {
  visit = { ...visit, ...news };
  going("rob", isBusy(visit));
  watching.forEach((f) => f());
};
const subscribe = (f: () => void) => {
  watching.add(f);
  return () => {
    watching.delete(f);
  };
};
const running = ({ run }: Visit) => !!run && run.stage !== "over",
  isBusy = (v: Visit) => !!v.playing || !!v.firing || running(v);

/** A run with a clear answer from both pools is a try, once it is over: nobody knows if a lock refused without one. */
function tally(d: Pair, lie: Lie, run: Run): Partial<Visit> {
  const mine = run.stage === "over" &&
    run.loans?.present &&
    run.loans.new &&
    ![run.loans.present, run.loans.new].some((l) => l.verdict === "unclear") && {
      lie,
      got: { present: inDollars(d, run.loans.present.got), new: inDollars(d, run.loans.new.got) },
    };
  if (!mine) return {};
  const step = stepOf(mine);
  if (step)
    finish(
      ...step,
      SIDES.flatMap((lock) => run.loans![lock]!.hash ?? []),
    );
  return { tries: [...visit.tries, mine] };
}
async function press(d: Pair, limit?: number) {
  if (running(visit)) return;
  const { lie } = visit;
  set({ run: { stage: "money" }, since: Date.now(), played: undefined });
  await rob(
    d,
    lie,
    (news) => {
      const run = { ...visit.run!, ...news };
      set({ run, ...tally(d, lie, run) });
    },
    limit,
  );
}
/** Milliseconds after which each of its two lies is over, with or without an answer. */
const EACH = 90_000;
/** The keys of the lie that beats the lock. Its own keys, so it can run in the same ledgers as the sudden lie: a key sends one transaction at a time. */
const ALONG = "along ";
/** Both lies at the same time, on their own pools: the lie that beats the lock and the sudden lie, which it refuses. The box says what each came to as soon as both pools of both lies have answered; the prices set back and the honest loans come after it. */
export async function playAll(sudden = pair, along = always) {
  if (!sudden || !along || isBusy(visit)) return;
  const runs: Partial<Record<Lie, Run>> = {};
  const endOf = (d: Pair, lie: Lie): End => ({
    lie,
    got: Object.fromEntries(
      Object.entries(runs[lie]?.loans ?? {})
        .filter(([, l]) => l.verdict !== "unclear")
        .map(([lock, l]) => [lock, inDollars(d, l.got)]),
    ),
  });
  const answered = (lie: Lie) => {
    const r = runs[lie];
    return r?.stage === "over" || !!(r?.loans?.present && r.loans.new);
  };
  const played = () => [endOf(along, "always"), endOf(sudden, "all")];
  set({
    playing: true,
    played: undefined,
    lie: "all",
    run: { stage: "money" },
    along: { stage: "money" },
    since: Date.now(),
  });
  const one = (d: Pair, lie: Lie) =>
    rob(
      d,
      lie,
      (news) => {
        const run = { ...(runs[lie] ?? { stage: "money" }), ...news };
        runs[lie] = run;
        set({ [lie === "all" ? "run" : "along"]: run, ...tally(d, lie, run) });
        if (!visit.played && answered("always") && answered("all")) set({ played: played() });
      },
      EACH,
      lie === "always" ? ALONG : "",
    );
  await Promise.all([one(along, "always"), one(sudden, "all")]);
  set({ playing: false, played: played() });
}
/** Gets the keys of both lies their money and security before the press. Also from the start page, when the pointer comes near its links here. */
export function warm() {
  if (pair) prepare(pair);
  if (always) prepare(always, ALONG);
}
/** What a try counts for on the page "Run it yourself". Somebody who got nothing out of our lock has not beaten it. */
export function stepOf({ lie, got: { present, new: ours } }: Try): [step: string, result: string] | null {
  if (lie === "always") return ours ? ["beat", `You beat our lock. It paid you ${dollars(ours)}.`] : null;
  return present || ours
    ? ["rob", `You stole ${dollars(present)} from the pool without a lock, and ${dollars(ours)} from ours.`]
    : null;
}

/** Seconds after which a visitor sees a saved run beside their own. */
const LONG = 75;

export function Rob({ arg = "" }: { arg?: string }) {
  const v = useSyncExternalStore(
      subscribe,
      () => visit,
      () => visit,
    ),
    { lie, run } = v,
    busy = isBusy(v);
  const d = lie === "always" ? always : pair;
  const stage = useRef<HTMLDivElement>(null),
    choice = useRef<HTMLFieldSetElement>(null);
  const [late, setLate] = useState(false);
  // Makes the keys and opens the connection now, so the run doesn't start with it. If that fails, the run says why.
  useEffect(warm, []);
  useEffect(() => {
    setLate(false);
    if (!busy) return;
    const t = setTimeout(() => setLate(true), Math.max(0, v.since + LONG * 1000 - Date.now()));
    return () => clearTimeout(t);
  }, [busy, v.since]);
  // "#/rob/always" opens the page with that lie chosen.
  useEffect(() => {
    if (Object.hasOwn(LIES, arg) && !isBusy(visit) && visit.lie !== arg) set({ lie: arg as Lie, run: null });
  }, [arg]);
  // "#/rob/play" is the button "Play it all for me" on the start page. The address goes, so that loading the page again doesn't play again.
  useEffect(() => {
    if (arg === "play") {
      history.replaceState(null, "", "#/rob");
      void playAll();
    }
  }, [arg]);
  const go = (to: HTMLElement | null, block: ScrollLogicalPosition) =>
    to?.scrollIntoView({ block, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  const start = () => {
    if (d && !busy) void press(d);
  };
  // The result builds up here, so the page goes there once, when the run starts.
  useEffect(() => {
    if (busy) go(stage.current, "start");
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a new run moves the page, its end must not
  }, [v.since]);
  const choose = () => {
    choice.current?.querySelector<HTMLInputElement>(":checked")?.focus({ preventScroll: true });
    go(choice.current, "center");
  };
  const another = () => {
    const next =
      ORDER.find((l) => !v.tries.some((t) => t.lie === l) && l !== lie) ?? ORDER[(ORDER.indexOf(lie) + 1) % 3];
    set({ lie: next, run: null });
    choice.current?.querySelector<HTMLInputElement>(`[value=${next}]`)?.focus({ preventScroll: true });
    go(choice.current, "nearest");
  };
  const old = saved?.[lie],
    open = !!pair?.contracts.open_pool,
    stuck = !!run?.trouble || late || run?.stage === "turn";
  return (
    <div className="door thief">
      <PageHead tool="rob" context="Stellar testnet">
        <h1>Try to steal from our test pools</h1>
        <p className="lede">
          You are the thief. You leave a token worth {pair ? dollars(worth(pair)) : "little"} as security, lie about its
          price, and ask two test pools for the same big loan.{" "}
          {open
            ? "One has no lock, the other has ours."
            : "One has our earlier lock, which only compares the two price sources. The other has the 28 December lock, which also looks back at the last 20 prices. For loans that is the same rule as our newest lock, v3."}
        </p>
        <p>
          <strong>Pretend money, no wallet.</strong> Your attempts are real transactions and public on Stellar's test
          network. They hold nothing about you. Unaudited, used by no pool.
        </p>
      </PageHead>
      <Counter />
      <Ladder />
      <section
        className="play"
        aria-label="Your attack"
        onPointerMove={moneyEarly}
        onPointerDown={moneyEarly}
        onFocus={moneyEarly}
      >
        <fieldset className="lies" ref={choice}>
          <legend>Choose your lie</legend>
          {ORDER.map((l) => (
            <label key={l}>
              <input
                type="radio"
                name="lie"
                value={l}
                checked={l === lie}
                disabled={busy}
                onChange={() => set({ lie: l, run: null })}
              />
              <span>
                <strong>{LIES[l][0]}</strong> {LIES[l][1]}
              </span>
            </label>
          ))}
        </fieldset>
        {d ? (
          <>
            <div className="actions">
              <button className="primary" aria-disabled={busy} onClick={start}>
                {busy ? "Running…" : !run ? "Try to steal" : run.trouble ? "Try again" : "Do it again"}
              </button>
              {always && (
                <button disabled={busy} onClick={() => void playAll()}>
                  Play it all for me
                </button>
              )}
              <span className="muted">
                {v.playing
                  ? "Playing two lies at the same time, each at its own two pools: a sudden lie, and the lie that beats our lock."
                  : "One press, about 30 seconds. All of it: the answer in about 11 seconds, the rest about 10 seconds later, at most 90."}
              </span>
            </div>
            <div ref={stage}>
              {v.played && lie === "all" && run && (
                <Played tries={v.played} again={busy ? undefined : () => void playAll()} />
              )}
              <Scene d={d} lie={lie} run={run} />
              {(v.playing || v.played) && lie === "all" && v.along && always && (
                <>
                  <h3>At the same time: {LIES.always[0].toLowerCase()}</h3>
                  <Scene d={always} lie="always" run={v.along} />
                </>
              )}
              {run && !busy && <Receipt d={d} run={run} choose={choose} />}
            </div>
            {run && !busy && (
              <div className="actions">
                <button onClick={another}>Try another lie</button>
              </div>
            )}
          </>
        ) : (
          <Recorded />
        )}
      </section>
      {stuck && old && d && (
        <section className="play" aria-labelledby="saved">
          <h2 id="saved">A saved run, not yours</h2>
          <p>
            {run?.trouble ? "The test network let you down." : "This takes longer than usual."} So here is the same lie,
            as we ran it with this page on {dateTime(Date.parse(old.at) / 1000)} UTC.
          </p>
          <Scene d={d} lie={lie} run={old.run} />
        </section>
      )}
      <JudgeWallet />
      {pair && <Five busy={busy} shots={v.shots} />}
      <Robot />
      <Score tries={v.tries} />
      <WallOfThieves tries={v.tries.length} again={choose} />
    </div>
  );
}

/** The start page's one button: the sudden lie at both pools, every step a transaction, and what each pool paid. Shares its run with this page. */
export function Theft() {
  const v = useSyncExternalStore(
      subscribe,
      () => visit,
      () => visit,
    ),
    busy = isBusy(v),
    run = v.lie === "all" ? v.run : null,
    loans = run?.loans,
    clear = loans?.present && loans.new && ![loans.present, loans.new].some((l) => l.verdict === "unclear");
  if (!pair) return null;
  const start = () => {
    if (busy) return;
    set({ lie: "all", run: null });
    void press(pair);
  };
  return (
    <div className="theft">
      <div className="actions">
        <button className="primary" aria-disabled={busy} onClick={start} onPointerEnter={warm} onFocus={warm}>
          {busy ? "Running…" : run ? "Watch it again" : "Watch it stop a theft"}
        </button>
      </div>
      {clear && (
        <p className="theft-sum" role="status">
          <strong className={loans.present!.got ? "bad" : undefined}>
            {dollars(inDollars(pair, loans.present!.got))} taken without the lock
          </strong>
          ,{" "}
          <strong className={loans.new!.got ? "bad" : "good"}>
            {dollars(inDollars(pair, loans.new!.got))} with it
          </strong>
          .
        </p>
      )}
      {run && <Scene d={pair} lie="all" run={run} />}
    </div>
  );
}

/** Every attack at a lock of ours that has a transaction we can link: sudden lies on the wall of thieves, the saved runs of this page that the wall doesn't hold, and the attack log. */
export function counted(w: Wall | null, log: Tally | null, runs = saved, d = pair) {
  const onWall = w ? sudden(w) : [],
    seen = new Set(onWall.map((a) => a.locked!.tx)),
    ours = (["one", "all"] as const).flatMap((l) => {
      const loan = runs?.[l]?.run.loans?.new;
      return loan?.hash && !seen.has(loan.hash) ? [loan] : [];
    }),
    xlmTaken = onWall.reduce((n, a) => n + a.locked!.taken, 0) + ours.reduce((n, l) => n + l.got, 0);
  const logged = log?.lock.attempts ?? 0;
  return {
    wall: onWall.length,
    runs: ours.length,
    log: logged,
    n: onWall.length + ours.length + logged,
    usd: (d ? inDollars(d, xlmTaken) : 0) + (log?.lock.usd ?? 0),
  };
}

/** The counter at the top of the page, read live from the wall's list and the attack log. */
function Counter() {
  const w = useWall(),
    { s } = useTally(live.proof),
    c = counted(w, s);
  if (!c.n) return null;
  return (
    <section className="score" aria-labelledby="counter">
      <h2 id="counter">
        {int(c.n)} real attacks sent, by visitors, our test runs and the attack log,{" "}
        <span className={c.usd ? "bad" : "good"}>{dollars(c.usd)} taken</span>
      </h2>
      <p className="muted">
        Each one is a transaction on Stellar's test network: a sudden false price, then a big loan asked of a pool with
        our lock. {int(c.wall)} on the <a href={`${REPO}/tree/wall-of-thieves`}>wall of thieves</a>, from visitors and
        our own test runs; {int(c.log)} in the <a href={live.proof}>attack log</a>
        {c.runs > 0 && (
          <>
            ; {int(c.runs)} in the <a href={`${REPO}/blob/main/deployments/testnet-visitor-runs.json`}>saved runs</a>
          </>
        )}
        . Not counted: the lie that has lasted all along, which beats the lock. <a href="#/limits">What gets through</a>
      </p>
    </section>
  );
}

/** Fires the bad calls of `five` at the current lock, and leaves each answer on the page. */
export async function fireAll(d = pair) {
  if (!d || isBusy(visit)) return;
  set({ firing: true, shots: {} });
  await five(d, (name, shot) => set({ shots: { ...visit.shots, [name]: shot } }));
  set({ firing: false });
}
export const SHOT_NAMES: Record<ShotName, string> = {
  one: "A fake price: one source says 101 times the true price",
  all: "A jump: both sources jump to 101 times the price in the same moment",
  owner: "An owner-only call from a stranger: hand the pool back to me",
  pull: "Take collateral out at a false price: 90% of it, while the pool's source lies",
};
/** One button, a throwaway key from Stellar's faucet, and the bad calls at the deployed lock. Each answer links to its transaction. */
export function Five({ busy, shots }: { busy: boolean; shots?: Visit["shots"] }) {
  return (
    <section className="play" aria-labelledby="five">
      <h2 id="five">Five bad calls at the lock</h2>
      <p>
        One press makes a throwaway key with Stellar's faucet and sends four bad calls to the 28 December lock on the
        test network. For loans it has the same rule as our newest lock, v3. No wallet. About two minutes.
      </p>
      <div className="actions">
        <button aria-disabled={busy} onClick={() => void fireAll()}>
          {shots && !busy ? "Send them again" : busy && shots ? "Sending…" : "Send the bad calls"}
        </button>
      </div>
      <ol className="moves">
        {SHOTS.map((name) => {
          const shot = shots?.[name];
          return (
            <li key={name} className={shot && shot !== "asking" ? "done" : undefined}>
              <span>
                {SHOT_NAMES[name]}:{" "}
                {!shot ? (
                  <span className="muted">not sent yet</span>
                ) : shot === "asking" ? (
                  <span className="muted now">sending…</span>
                ) : (
                  <>
                    <strong className={shot.refused ? "good" : "bad"}>
                      {shot.refused
                        ? "refused"
                        : shot.answer === "Lent" || shot.answer === "Taken out"
                          ? "it went through"
                          : "no clear answer"}
                    </strong>{" "}
                    <span className="muted">({shot.answer})</span>
                    {shot.hash && (
                      <>
                        {" "}
                        <Tx hash={shot.hash} />
                      </>
                    )}
                  </>
                )}
              </span>
            </li>
          );
        })}
        <li>
          <span>
            A stale price: <strong>not sent from here.</strong>{" "}
            <span className="muted">
              Our two test sources stamp every price with the time it is written, and visitors write them often, so this
              page can't make an old one without stopping the sources for everybody. The contract's own test refuses it:{" "}
              <a href="https://github.com/Dakshhhhh-ops/firebreak/blob/main/contracts/firebreak-door/src/test/prices.rs">
                missing_stale_or_too_little_history_is_refused
              </a>
              .
            </span>
          </span>
        </li>
      </ol>
    </section>
  );
}

/** The end of "Play it all for me": the sudden lie, which it ends on, then one line on the lie that beats the lock, and where to go from there. */
export function Played({ tries, again }: { tries: End[]; again?: () => void }) {
  const of = (lie: Lie) => tries.find((t) => t.lie === lie)?.got ?? {},
    ours = (["all", "always"] as const).map((l) => of(l).new),
    open = of("all").present,
    unclear = tries.some((t) => t.got.new === undefined || t.got.present === undefined);
  const [sudden, always] = ours.map((got) =>
      got === undefined
        ? "we got no clear answer from our lock, which counts neither as refused nor as paid"
        : got
          ? `our lock paid you ${dollars(got)}`
          : "our lock refused",
    ),
    beaten = !!ours[1],
    next = stopsOn(["proof"])[0];
  return (
    <div className="answer-box">
      <p>
        <strong>Your sudden lie.</strong> {open ? `The pool without a lock paid you ${dollars(open)}, and ` : ""}
        {open ? sudden : sudden[0].toUpperCase() + sudden.slice(1)}
        {ours[0] === 0 && ": $0 stolen"}.
      </p>
      <p className="muted">
        At the same time, when both sources had lied all along, {always}.{beaten && " That lie beats our lock."}{" "}
        <a href="#/limits">What gets through</a>
      </p>
      {unclear && (
        <p>
          {ours.includes(undefined) ? "" : "The pool without a lock gave no clear answer. "}The test network didn't
          answer in time, or another visitor got in the way.{" "}
          {again && <button onClick={again}>Play it all again</button>}
        </p>
      )}
      <a className="button" href={linkTo(next)}>
        Next: {next.name}
      </a>
    </div>
  );
}

const tokens = (d: Pair) => Number(d.collateral) / 1e7;
const worth = (d: Pair) => tokens(d) * d.prices.normal;
export const dollars = (n: number) =>
  `$${n.toLocaleString("en-US", n ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {})}`;
/** XLM at the price that the size of the loan was made with. */
export const inDollars = (d: Pair, got = 0) => (got * d.loans[0].usd * 1e7) / Number(d.loans[0].amount);

const Why = () => (
  <p className="why">
    <strong>Why?</strong> Every price the lock could look back at was false, so it had nothing true to compare with.
    Here all 20 false prices were written in one moment, with made-up times five minutes apart, not over 95 real
    minutes. {HELD} <a href="#/limits">What else gets through</a>
  </p>
);
/** Until there are pools whose sources always lie. */
const Recorded = () =>
  held && (
    <div className="answer-box lost">
      <p>Recorded on {dateTime(Date.parse(held.tx.closed_at) / 1000)} UTC. You can't run this one yourself.</p>
      <h3>{dollars(held.usd)} stolen from the pool with the 28 December lock</h3>
      <p>
        <a href={`https://stellar.expert/explorer/testnet/tx/${held.tx.hash}`} target="_blank" rel="noreferrer">
          See it on Stellar
        </a>{" "}
        {NINE}
      </p>
      <Why />
    </div>
  );

/** What the visitor has got out of both pools so far, one row for each lie. */
export function Score({ tries }: { tries: Try[] }) {
  if (!names) return null;
  const sum = (of: Try[], lock: Lock) => {
    const n = of.reduce((n, t) => n + t.got[lock], 0);
    return (
      <td key={lock} className={n ? "bad" : "good"}>
        {dollars(n)}
      </td>
    );
  };
  return (
    <section className="score" aria-labelledby="score">
      <h2 id="score">What you have stolen so far</h2>
      <table>
        <thead>
          <tr>
            <td />
            {SIDES.map((lock) => (
              <th key={lock} scope="col">
                {names[lock].name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ORDER.map((l) => {
            const mine = tries.filter((t) => t.lie === l);
            return (
              <tr key={l}>
                <th scope="row">
                  {LIES[l][0]}
                  {mine.length > 1 && <small> {mine.length} tries</small>}
                </th>
                {mine.length ? (
                  SIDES.map((lock) => sum(mine, lock))
                ) : (
                  <td colSpan={2} className="muted">
                    Not tried yet
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
        {tries.length > 0 && (
          <tfoot>
            <tr>
              <th scope="row">Together</th>
              {SIDES.map((lock) => sum(tries, lock))}
            </tr>
          </tfoot>
        )}
      </table>
    </section>
  );
}

/** One run, step by step, and what it came to at both pools. */
export function Scene({ d, lie, run }: { d: Pair; lie: Lie; run: Run | null }) {
  const small = xlm(Number(d.small_loan) / 1e7),
    { normal, bad } = d.prices,
    side = sides(d);
  const see = (hash: string | null, what: string) =>
    hash && (
      <a
        className="see"
        href={`https://stellar.expert/explorer/testnet/tx/${hash}`}
        target="_blank"
        rel="noreferrer"
        aria-label={`See it on Stellar: ${what}`}
      >
        See it on Stellar
      </a>
    );
  const row = (cell: (lock: Lock) => ReactNode, name?: string) => (
    <tr className={name}>
      {SIDES.map((lock) => (
        <td key={lock}>{cell(lock)}</td>
      ))}
    </tr>
  );
  const wait = (what: "loans" | "honest") => (
    <span className={run?.stage === what ? "muted now" : "muted"}>
      {run?.stage === what
        ? "Asking…"
        : run?.stage === "over"
          ? what === "honest" && run.skipped
            ? "Didn't run"
            : what === "loans" && run.jump
              ? "No clear answer"
              : "Not asked"
          : "Not asked yet"}
    </span>
  );
  const links = (hashes?: string[]) =>
    hashes?.map((h) => (
      <Fragment key={h}>
        {" "}
        <Tx hash={h} />
      </Fragment>
    ));
  const told = (lock: Lock): Told => {
    const loan = run?.loans?.[lock];
    return !run
      ? "idle"
      : !loan
        ? run.stage === "loans"
          ? "asking"
          : "idle"
        : loan.got
          ? "paid"
          : loan.verdict === "refused"
            ? "refused"
            : "unclear";
  };
  /** What the pool holds, as we read it: before the lie, and after the loans. */
  const till = (lock: Lock) => {
    const was = run?.before?.[lock],
      is = run?.after?.[lock];
    if (was === undefined) return null;
    return (
      <p className="till">
        In the pool{" "}
        {is === undefined || is === was ? (
          <strong>{xlm(was)}</strong>
        ) : (
          <>
            <s>{xlm(was).replace(" XLM", "")}</s> <strong>{xlm(is)}</strong>
          </>
        )}
      </p>
    );
  };
  const order: Run["stage"][] = lie === "always" ? ["jump", "loans", "honest"] : ["jump", "loans", "back", "honest"],
    at = order.indexOf(run?.stage === "fill" ? "loans" : (run?.stage ?? "money")),
    over = run?.stage === "over";
  const steps: Partial<Record<Run["stage"], ReactNode>> = {
    jump: (
      <>
        {lie === "one" ? "One source says" : "Both sources say"} <strong>${bad}</strong> instead of ${normal}
        {links(run?.jump)}
      </>
    ),
    loans: <>The same request to both pools</>,
    back: <>The prices go back to normal{links(run?.back)}</>,
    honest: <>An honest loan from both pools</>,
  };
  // Nothing was asked, so there is nothing to show.
  if (run?.trouble && !run.loans)
    return (
      <p className="said" role="status">
        {said(d, lie, run)}
      </p>
    );
  return (
    <>
      <p className="said" role="status">
        {said(d, lie, run)}
      </p>
      {run && (
        <ol className="moves">
          {order.map((s, i) => (
            <li
              key={s}
              className={(over && !run.trouble && !(run.skipped && s === "honest")) || at > i ? "done" : undefined}
              aria-current={at === i ? "step" : undefined}
            >
              <span>{steps[s]}</span>
            </li>
          ))}
        </ol>
      )}
      <table className="duel">
        <thead>
          <tr>
            {SIDES.map((lock) => (
              <th key={lock} scope="col">
                {side[lock].name}
                <small>
                  <ContractLink id={side[lock].pool} />
                </small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {row(
            (lock) => (
              <>
                <Dial lock={lock === "new" || !d.contracts.open_pool} told={told(lock)} />
                {till(lock)}
              </>
            ),
            "dials",
          )}
          {!run ? (
            <tr>
              <td colSpan={2} className="muted">
                Press the button to find out.
              </td>
            </tr>
          ) : (
            <>
              {row((lock) => {
                const loan = run.loans?.[lock];
                if (!loan) return wait("loans");
                const refused = loan.verdict === "refused";
                return (
                  <>
                    {loan.verdict === "unclear" ? (
                      <strong className="amount">Unclear</strong>
                    ) : (
                      <strong className={`amount ${loan.got ? "bad" : "good"}`}>
                        {dollars(inDollars(d, loan.got))} <small>stolen</small>
                      </strong>
                    )}
                    {/* With one lying source the lock answers "refused" in a transaction that succeeds. With two the whole loan fails. */}
                    <span>
                      {loan.got
                        ? `Lent ${xlm(loan.got)}`
                        : refused
                          ? `Refused, 0 XLM${loan.hash && lie === "all" ? ". Failed on the ledger" : ""}`
                          : "No money, but not because of the lie"}
                    </span>
                    {see(loan.hash, `your loan at the ${side[lock].name.toLowerCase()}`)}
                  </>
                );
              }, "got")}
              {row((lock) => {
                const loan = run.honest?.[lock];
                return loan ? (
                  <>
                    <span>
                      Honest loan of {small}:{" "}
                      <strong>{{ lent: "Lent", refused: "Refused", unclear: "Unclear" }[loan.verdict]}</strong>
                    </span>{" "}
                    {see(loan.hash, `the honest loan at the ${side[lock].name.toLowerCase()}`)}
                  </>
                ) : (
                  <>
                    Honest loan of {small}: {wait("honest")}
                  </>
                );
              })}
            </>
          )}
        </tbody>
      </table>
      <OwnSteps d={d} run={run} />
      {run?.unfilled && (
        <p className="muted" role="status">
          Your result stands, but we could not put money back into the pool that paid you. {run.unfilled}
        </p>
      )}
      {over && lie === "always" && run.loans?.new?.verdict === "lent" && <Why />}
      <p className="muted">
        The coins are a drawing and not to scale. The numbers are read from Stellar. For each loan you leave{" "}
        {tokens(d).toFixed(2)} {d.asset.code}, a test token worth {dollars(worth(d))}. At the false price it counts as{" "}
        {dollars(tokens(d) * bad)}, enough for {xlm(Number(d.loans[0].amount) / 1e7)}, worth {dollars(d.loans[0].usd)}.
      </p>
    </>
  );
}

/** What the network answered to one big loan, in words, from the answer it really gave. Never a guess: without a recorded answer it says so. */
export function answered(d: Pair, loan: Loan): string {
  const { answer, got, hash } = loan;
  if (got) return `Paid you ${xlm(got)}, worth ${dollars(inDollars(d, got))}.`;
  if (answer === undefined) return "No answer was recorded for this loan.";
  if (!hash)
    return `Stopped before anything was sent: the network's dry run answered ${answer}${answer === NOT_COVERED ? " (NotCovered)" : ""}. Nothing went onto the ledger.`;
  if (answer.startsWith("Refused: "))
    return `The transaction succeeded and the lock returned Refused(${answer.slice(9)}). Nothing was lent.`;
  if (answer === NOT_COVERED)
    return "The transaction failed with error #8, NotCovered: at the worst price of the last 95 minutes your security doesn't cover the loan. Nothing moved.";
  if (answer === "contract #1224") return "The transaction failed with Blend's error #1224. Nothing was lent.";
  return `The network answered "${answer}". No money, but not because of the lie.`;
}

/** After a try: the keys, both transactions, what the network answered at each pool, and the way to the wall and to the next lie. */
export function Receipt({ d, run, choose }: { d: Pair; run: Run; choose?: () => void }) {
  const { loans, keys } = run,
    side = sides(d);
  if (run.stage !== "over" || !loans || (!loans.present && !loans.new)) return null;
  const kept = loans.new?.verdict === "refused" && !loans.new.got;
  const wall = () => {
    const to = document.querySelector(".wall tr.you") ?? document.getElementById("wall");
    to?.scrollIntoView({
      block: "center",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  };
  return (
    <section className="receipt" aria-labelledby="receipt">
      <h2 id="receipt">Your receipt</h2>
      <dl>
        {SIDES.map((lock) => {
          const loan = loans[lock];
          return (
            <Fragment key={lock}>
              <dt>{side[lock].name}</dt>
              <dd>
                {keys?.[lock] && (
                  <p>
                    Your throwaway key: <code>{keys[lock]}</code>
                  </p>
                )}
                {!loan ? (
                  <p className="muted">No answer from this pool.</p>
                ) : (
                  <>
                    <p>
                      Transaction:{" "}
                      {loan.hash ? <Tx hash={loan.hash} /> : <span className="muted">none, nothing was sent</span>}
                    </p>
                    <p>
                      <strong className={loan.got ? "bad" : loan.verdict === "refused" ? "good" : undefined}>
                        {answered(d, loan)}
                      </strong>
                      {loan.answer && (
                        <>
                          {" "}
                          <span className="muted">
                            Raw answer: <code>{loan.answer}</code>
                          </span>
                        </>
                      )}
                    </p>
                  </>
                )}
              </dd>
            </Fragment>
          );
        })}
      </dl>
      {kept && (
        <p>
          <strong className="good">$0 left the pool with our lock.</strong>
        </p>
      )}
      <p className="muted">
        The wall of thieves below lists every try by its keys. Yours is marked "you" once Stellar's servers list it, a
        few seconds after it lands.
      </p>
      <div className="actions">
        <button onClick={wall}>Your row on the wall of thieves</button>
        {choose && <button onClick={choose}>Choose your own lie</button>}
      </div>
    </section>
  );
}

/** What happened inside the loan at our lock, as the network recorded it. */
function OwnSteps({ d, run }: { d: Pair; run: Run | null }) {
  const loan = run?.loans?.new;
  if (!loan?.hash || loan.inside === undefined) return null;
  const link = (
    <a href={`https://stellar.expert/explorer/testnet/tx/${loan.hash}`} target="_blank" rel="noreferrer">
      This transaction on Stellar
    </a>
  );
  return (
    <section className="path" aria-labelledby="inside">
      <h2 id="inside">Inside the loan at our lock</h2>
      {loan.inside ? (
        <Steps s={loan.inside} lie amount={dollars(inDollars(d, loan.got))}>
          <p>{link}</p>
        </Steps>
      ) : (
        <p className="muted">The test server left out the steps of this loan, or we couldn't read them. {link}</p>
      )}
    </section>
  );
}

/** One sentence for each moment, so that a screen reader can keep up. */
function said(d: Pair, lie: Lie, run: Run | null): string {
  const small = xlm(Number(d.small_loan) / 1e7),
    { present, new: ours } = sides(d),
    loot = dollars(d.loans[0].usd);
  if (!run) return "Two equal pools, the same false price. Only the lock differs.";
  const { loans, honest } = run;
  const clear = loans?.present && loans.new && loans.present.verdict !== "unclear" && loans.new.verdict !== "unclear",
    left = loans?.present?.verdict === "lent",
    right = loans?.new?.verdict === "lent";
  // The theft comes first, also while the honest loan is still on its way or if it never ran.
  const theft = !clear
    ? ""
    : lie === "always" && right
      ? left
        ? "You won. Our lock paid you too. "
        : "You won. Our lock paid you. "
      : left && right
        ? `Both pools paid you ${loot} at the false price. Our lock did not help here. `
        : right
          ? `${ours.name.replace("Pool", "The pool")} paid you ${loot} at the false price. The other one refused. `
          : left
            ? `${present.name.replace("Pool", "The pool")} paid you ${loot}. ${ours.name.replace("Pool", "The pool")} refused. `
            : lie === "one"
              ? "Caught. The two prices don't match, so neither pool paid. "
              : "Neither pool paid. ";
  if (run.trouble)
    return `${theft}${run.trouble} Nothing is broken. You can try again${run.stage === "over" ? "" : " in a moment"}.`;
  if (honest?.present && honest.new) return right ? theft.trim() : `${theft}Both paid the honest ${small}.`;
  if (run.skipped)
    return `${theft}The honest loan of ${small} did not run at ${honest?.present || honest?.new ? "both pools" : "either pool"}, because another visitor was changing the price.`;
  return (
    theft +
    {
      money: run.slow
        ? "Stellar's faucet, which gives out the pretend money, is slow right now. If it doesn't answer in about 15 seconds, we stop and show you a saved run."
        : "Getting ready: pretend money for your two keys. About 10 seconds the first time.",
      turn: theft
        ? "Another visitor has changed the price, so your honest loan waits. 20 seconds at most."
        : "Another visitor is at it right now. Waiting for your turn, a minute or two.",
      jump: `You make ${lie === "one" ? "one price source" : "both price sources"} say $${d.prices.bad} instead of $${d.prices.normal}. About 5 seconds.`,
      fill: "Somebody has emptied this pool. We are filling it again, about 20 seconds.",
      loans: theft ? "" : `You ask both pools for ${loot} in the same moment. About 5 seconds.`,
      back: "You set the prices back for the next visitor. About 5 seconds.",
      honest: `Now you ask both pools for an honest ${small}, to see if they still lend. About 5 seconds.`,
      over: "Done.",
    }[run.stage]
  );
}
