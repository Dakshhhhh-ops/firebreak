// The visitor drags the newest price up. The same arithmetic as in the contracts says what two pools would lend.
import { type CSSProperties, type PointerEvent, useRef, useState } from "react";
import settingsJson from "../generated/poolsettings.json";
import savedJson from "../generated/robruns.json";
import visitorsJson from "../generated/visitors.json";
import { largest, lockLends, poolLends, type Settings } from "../lib/loan";

const settings = settingsJson as unknown as Settings | null,
  visitors = visitorsJson as {
    collateral: string;
    prices: { normal: number; bad: number };
    loans: { amount: string; usd: number }[];
  } | null,
  /** The run of "Try to steal" with a sudden lie on both sources, saved from the test network. */
  saved = (savedJson as { all?: { run: { loans?: Record<"present" | "new", { hash: string; got: number }> } } } | null)
    ?.all?.run.loans;
const UNIT = 1e14,
  ROUNDS = 20;
/** The top is the false price of the button "Try to steal", so that both show the same loan. */
const TOP = visitors ? Math.round(visitors.prices.bad / visitors.prices.normal) : 100;
/** Where it starts: at the button's lie, so that the first figures seen are those of the run on the test network. */
const START = TOP;
/** XLM of a saved loan in dollars, at the price the button's loan was sized with. */
const paid = (xlm: number) => (xlm * visitors!.loans[0].usd * 1e7) / Number(visitors!.loans[0].amount);
const cents = (n: number) => `$${n.toFixed(n ? 2 : 0)}`;

/** What both pools lend on the same collateral when its newest price, or each of the last 20, is `times` the true one (or `price`). In dollars. `ask`: the thief asks for at most this loan. */
export function attack(
  s: Settings,
  collateral: bigint,
  normal: number,
  times: number,
  lasted: boolean,
  ask?: bigint,
  price?: number,
) {
  const truth = BigInt(Math.round(normal * UNIT)),
    lie = price === undefined ? truth * BigInt(times) : BigInt(Math.round(price * UNIT)),
    prices = Array.from({ length: ROUNDS }, (_, i) => (i === 0 || lasted ? lie : truth));
  const usd = (loan: bigint) => (Number(loan) / 1e7) * (Number(s.reserves.token_xlm.price) / UNIT);
  const most = largest((n) => poolLends(s, collateral, n, prices)),
    wanted = ask !== undefined && ask < most ? ask : most,
    honest = largest((n) => poolLends(s, collateral, n, [truth]));
  return {
    claim: Number(lie) / UNIT,
    worth: (Number(collateral) / 1e7) * normal,
    open: usd(wanted),
    locked: lockLends(s, collateral, wanted, prices) ? usd(wanted) : 0,
    honest: lockLends(s, collateral, honest, prices) ? usd(honest) : 0,
  };
}

interface Start {
  times?: number;
  lasting?: boolean;
}
export const TryLie = (start: Start) =>
  settings &&
  visitors && (
    <Instrument
      {...start}
      s={settings}
      collateral={BigInt(visitors.collateral)}
      normal={visitors.prices.normal}
      bad={visitors.prices.bad}
      ask={BigInt(visitors.loans[0].amount)}
    />
  );

function Instrument({
  s,
  collateral,
  normal,
  bad,
  ask,
  times: start = START,
  lasting = false,
}: Start & { s: Settings; collateral: bigint; normal: number; bad: number; ask: bigint }) {
  const [times, setTimes] = useState(start),
    [lasted, setLasted] = useState(lasting),
    [pulled, setPulled] = useState(false);
  const slider = useRef<HTMLInputElement>(null);
  const move = (n: number) => {
    setTimes(Math.min(TOP, Math.max(1, Math.round(n))));
    setPulled(true);
  };
  // The handle follows the finger in the same box that the line is drawn in. Keyboards and screen readers use the slider under it.
  const pull = (e: PointerEvent<HTMLElement>) => {
    const { bottom, height } = e.currentTarget.parentElement!.getBoundingClientRect();
    move(1 + ((bottom - e.clientY) / height) * (TOP - 1));
  };
  // Safari's engine can swallow the last move before the release, so the release counts too.
  const follow = (e: PointerEvent<HTMLElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) pull(e);
  };
  const { claim, worth, open, locked, honest } = attack(
      s,
      collateral,
      normal,
      times,
      lasted,
      ask,
      times === TOP ? bad : undefined,
    ),
    lying = times > 1,
    truth = cents(normal);
  const up = (times - 1) / (TOP - 1),
    at = (i: number) => (i === ROUNDS - 1 || lasted ? up : 0);
  const line = Array.from({ length: ROUNDS }, (_, i) => `${i ? "L" : "M"}${i} ${1 - at(i)}`).join("");
  const got = lying ? "stolen" : "lent, an honest loan",
    rate = lying ? `${times === TOP ? "about " : ""}${times} times the true price` : "the true price";
  return (
    <section className="lie" aria-labelledby="lie">
      <h2 id="lie">
        You are the thief. <span>Drag the last price up.</span>
      </h2>
      <div className={`feed${lasted ? " level" : ""}${up > 0.5 ? " top" : ""}`} style={{ "--up": up } as CSSProperties}>
        <div className="inner">
          <svg viewBox={`0 0 ${ROUNDS - 1} 1`} preserveAspectRatio="none" aria-hidden="true">
            <path d={line} />
          </svg>
          {Array.from({ length: ROUNDS - 1 }, (_, i) => (
            <i
              key={i}
              className={lasted && lying ? "false" : undefined}
              style={{ left: `${(100 * i) / (ROUNDS - 1)}%`, bottom: `${100 * at(i)}%` }}
            />
          ))}
          <input
            ref={slider}
            type="range"
            min={1}
            max={TOP}
            value={times}
            onChange={(e) => move(Number(e.target.value))}
            aria-orientation="vertical"
            aria-label={`The newest price of a token that is really worth ${truth}`}
            aria-valuetext={`${cents(claim)}, ${rate}. The pool without a lock lends ${cents(open)}. The pool with Firebreak lends ${cents(locked)}.`}
          />
          <div
            className="pull"
            aria-hidden="true"
            onPointerMove={follow}
            onPointerUp={follow}
            onPointerDown={(e) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              slider.current?.focus({ preventScroll: true });
              pull(e);
            }}
          >
            <b className={pulled ? undefined : "ask"} style={{ bottom: `${100 * up}%` }}>
              <svg viewBox="0 0 18 18">
                <path d="m5 7 4-4 4 4M5 11l4 4 4-4" />
              </svg>
            </b>
          </div>
          <p className="claim" aria-hidden="true">
            <strong>{cents(claim)}</strong> {rate}
          </p>
          {!(lasted && lying) && (
            <p className="before" aria-hidden="true">
              The 19 prices before: {truth}
            </p>
          )}
        </div>
      </div>
      <div className="outcome">
        <div>
          <h3>Without a lock</h3>
          <strong className={lying ? "bad" : undefined}>{cents(open)}</strong>
          <p>{got}</p>
        </div>
        <div className="ours">
          <h3>With Firebreak</h3>
          <strong className={!lying ? undefined : locked ? "bad" : "good"}>{cents(locked)}</strong>
          <p>{locked ? got : "stolen, loan refused"}</p>
          <svg className={locked ? "bolt" : "bolt shut"} viewBox="-40 -40 80 80" aria-hidden="true">
            {Array.from({ length: ROUNDS }, (_, i) => (
              <circle
                key={i}
                className={lying && (lasted || i === 0) ? "false" : undefined}
                cy="-35"
                r={i % 5 ? 2.2 : 3.2}
                transform={`rotate(${i * 18})`}
              />
            ))}
            <path d="M-7 0V-9a7 7 0 0 1 14 0V0" fill="none" stroke="currentColor" strokeWidth="3.4" />
            <rect x="-12" y="-2" width="24" height="18" fill="currentColor" />
          </svg>
        </div>
      </div>
      <p className="says" role="status">
        {!lying ? (
          "No lie yet. Both pools lend less than the tokens are worth."
        ) : locked ? (
          <>
            <b>The lock pays too.</b> All of the last 20 prices are false, so it has no true one to compare with.
          </>
        ) : (
          <>
            <b>Refused:</b> the 19 prices before the jump say {truth}.
            {honest > 0 && ` An honest loan of ${cents(honest)} still goes through.`}
          </>
        )}
      </p>
      <label className="lasted">
        <input type="checkbox" role="switch" checked={lasted} onChange={(e) => setLasted(e.target.checked)} />
        The lie has lasted 95 minutes
      </label>
      <p className="fine">
        You leave tokens worth {cents(worth)}, both price sources repeat your lie, and you ask for up to{" "}
        {cents(visitors!.loans[0].usd)}, the loan of the button "Try to steal". Calculated in your browser with the
        lock's own rule. The button does it for real, on the test network.
        {saved && (
          <>
            {" "}
            At the top, our saved run there got the same:{" "}
            <a href={`https://stellar.expert/explorer/testnet/tx/${saved.present.hash}`}>
              {cents(paid(saved.present.got))} without a lock
            </a>
            ,{" "}
            <a href={`https://stellar.expert/explorer/testnet/tx/${saved.new.hash}`}>
              {cents(paid(saved.new.got))} with ours
            </a>
            .
          </>
        )}
      </p>
    </section>
  );
}
