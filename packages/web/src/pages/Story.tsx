import { lazy, type ReactNode, Suspense } from "react";
import choiceJson from "../generated/choice.json";
import story from "../generated/story.json";
import worstJson from "../generated/worst.json";
import { worstStory } from "../lib/door";
import { usdShort } from "../lib/format";
import { StartNumbers } from "./AttackCount";
import { Heartbeat } from "./Heartbeat";
import { SiteCheckLine } from "./SiteCheck";
import { CheckAnyPool, LiveNow } from "./LiveNow";
import { WatchLine } from "./WatchLine";
import { TryLie } from "./TryLie";
import { type Needs, WhoNeedsIt } from "./WhoNeedsIt";

/** The one command of step 3. Kept here alone, so that it is easy to change. */
export const VERIFY_COMMAND = "node scripts/verify-claims.ts";
// The board's reads load with their own code, after the page.
const StatusLine = lazy(() => import("./Status").then((m) => ({ default: m.StatusLine })));

/** The thief page's keys get their test money while the visitor's pointer is on the way. Loads that page's code early too. */
const warm = () => void import("./Rob").then((m) => m.warm());

const door = story.door as { records: number } | null;
const { copies } = story,
  worst = worstStory(worstJson);
const repo = "https://github.com/Dakshhhhh-ops/firebreak";
const file = repo + "/blob/main/";
const cant: [string, ReactNode][] = [
  [
    worst ? "Two price sources that keep lying get through." : "Two wrong price sources get through.",
    "So does a price pushed up slowly. Then only a ceiling on what may leave in an hour is left.",
  ],
  [
    "It refuses some honest loans.",
    copies && (
      <>
        Of {copies.stayed_open} real loans, repeated on <a href={file + "docs/REHEARSAL.md"}>copies of two pools</a>{" "}
        without their teams, it refuses {copies.refused + (worst && story.new_lock ? story.new_lock.by_rule : 0)}:{" "}
        {copies.refused} at a ceiling of {copies.ceiling_pct}% of an asset's deposits
        {worst && story.new_lock && <>, {story.new_lock.by_rule} because of the last 20 prices</>}.
      </>
    ),
  ],
  [
    "At pools already open, collateral can leave.",
    "Where the owners can only set the pool's status, people in debt can still take it out at a false price.",
  ],
  ["No audit, no user.", "Nobody outside has audited it, and no pool uses it."],
];
const two = (choiceJson as Record<string, Record<string, { left: number }>> | null)?.two;
const HARD: [string, ReactNode][] = [
  [
    "Why not just a better price feed?",
    <>
      A feed that reads three sources follows two that lie.
      {two && (
        <>
          {" "}
          In <a href={file + "docs/WHY-NOT-A-FEED.md#with-three-sources"}>our simulation</a> of two such hours, a pool
          lost {usdShort(two.three.left)} with such a feed and {usdShort(two.lock.left)} with the lock, there without
          its second check.
        </>
      )}{" "}
      The lock's hourly ceiling kept the loss smaller. Same lie, no app changed: a new pool whose price feed is{" "}
      <a href={file + "deployments/testnet-memory-feed.json"}>a price feed of ours that remembers its last prices</a>.
      It gives no price when the check refuses or prices moved over 15% in about 95 minutes. A real move over 15%
      silences it too, and while it is silent nobody can borrow, take out security or start a liquidation. A slow lie,
      one under 15%, or one that outlasts the window passes. Only new pools can use it. Testnet only, unaudited, nobody
      uses it.
    </>,
  ],
  [
    "Who pays?",
    <>
      Nobody yet. On the main network the lock would cost a new pool{" "}
      <a href={file + "docs/NEW-POOL.md#what-it-costs"}>about 235 XLM in the first year</a>, without insurance and
      audit. A loan costs <a href={file + "eval/lock-bill.md"}>about 0.02 US cents more</a>, measured on the test
      network.
    </>,
  ],
  [
    "Why not wait for an audit?",
    <>
      Do wait, with real money. But <a href="#/plan">test your plan</a> now: that touches no pool, and the price source
      can't be changed later.
    </>,
  ],
];
export const Arrow = ({ back = false }: { back?: boolean }) => (
  <svg
    width="20"
    height="20"
    viewBox="0 0 20 20"
    style={{ transform: back ? "rotate(180deg)" : "" }}
    aria-hidden="true"
  >
    <path d="M2 10h15m-7-7 7 7-7 7" stroke="currentColor" strokeWidth="1.7" fill="none" />
  </svg>
);
export const Play = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M3 1.5v13L14 8Z" fill="currentColor" />
  </svg>
);
/** What a judge sees first: three steps, then the board's summary line. The story starts one step down. */
function Judges() {
  return (
    <section className="judges" aria-labelledby="judges">
      <p className="tour-tag">Everything here runs on Stellar's test network</p>
      <h1 id="judges">See it work in three steps</h1>
      <ol>
        <li>
          <a className="step" href="#/rob" onPointerEnter={warm} onFocus={warm}>
            Watch it refuse <span className="time">30 s</span>
          </a>
          <p>
            The pool without the lock pays, the pool with lock v3 refuses, an honest loan goes through, each with its
            stellar.expert transaction.
          </p>
        </li>
        <li>
          <a className="step" href="#/proof">
            Check every claim yourself <span className="time">60 s</span>
          </a>
          <p>Press "Check all": your browser reads each claim again from testnet and shows every one green.</p>
        </li>
        <li>
          <span className="step">
            One command <span className="time">60 s</span>
          </span>
          <p>
            In a clone, no install, Node 22.18 or newer: <code>{VERIFY_COMMAND}</code>. It ends in one line:{" "}
            <code>N/N PASS</code>.
          </p>
        </li>
      </ol>
      <Suspense fallback={<p className="status-line">Reading every part…</p>}>
        <StatusLine />
      </Suspense>
      <p className="fine">
        <a
          href="#/overview"
          onClick={(e) => {
            e.preventDefault();
            document.querySelector(".intro")?.scrollIntoView();
          }}
        >
          Or start with the story: February's attack, and a price you can fake
        </a>
      </p>
    </section>
  );
}

export function Story() {
  return (
    <>
      <Judges />
      <section className="intro">
        <div className="pitch">
          <p className="tour-tag">
            <svg width="26" height="26" viewBox="0 0 28 28" aria-hidden="true">
              <path
                stroke="currentColor"
                fill="none"
                strokeWidth="2"
                d="M2 16 26 4M2 24 26 12M4 15A10 10 0 0 1 19 5M24 13A10 10 0 0 1 9 23"
              />
            </svg>
            Stellar Hacks <span>/</span> Full Orbit
          </p>
          <p className="deck">
            On 22 February 2026 one false price let an attacker borrow{" "}
            {usdShort(story.replay!.borrowed_usd_without_firebreak)} from one pool on Stellar: YieldBlox, a lending pool
            on Blend's code. The pool's own price check refused the bad price once, then accepted it when it came again.
          </p>
          <h2 className="headline">
            Firebreak is a lock that a lending pool on Blend's code puts in front of its loans: when someone fakes a
            sudden price jump, the lock refuses the loan, and no money leaves the pool.
          </h2>
          <div className="choices">
            <a className="launch" href="#/rob" onPointerEnter={warm} onFocus={warm}>
              Try to steal from it <Arrow />
            </a>
          </div>
          <p className="fine">
            <b>Pretend money, no wallet.</b>{" "}
            <a href="#/rob/play" onPointerEnter={warm} onFocus={warm}>
              Play it all for me
            </a>
            .{" "}
            <a
              href="#/limits"
              onClick={(e) => {
                e.preventDefault();
                document.getElementById("where-it-loses")?.scrollIntoView();
              }}
            >
              Where it loses
            </a>
          </p>
          <Heartbeat />
          <SiteCheckLine />
        </div>
        <TryLie />
        <div className="numbers">
          <StartNumbers />
        </div>
      </section>
      <LiveNow />
      <WatchLine />
      <CheckAnyPool />
      {door && (
        <section className="story-section how">
          <p className="tour-tag">The lock</p>
          <h2>How does it work?</h2>
          <p>
            To borrow from a lending pool, you leave something valuable as security, called collateral. If its price is
            faked, the pool lends far more than it is worth. The lock compares two price sources and looks at the last
            20 prices. <a href={file + "docs/DOOR.md#limits"}>Set up as we describe</a>, the pool refuses any loan that{" "}
            <a href={file + "docs/DOOR-ATTACKS.md#past-the-lock"}>tries to skip the lock</a>.
          </p>
          <p>
            What is new: the lock uses the pool's own minimum-collateral setting (the smallest collateral a loan needs)
            to open and close it. So a running pool gets a price check it was never built for, and Blend's code stays as
            it is. It can't freeze a pool: repaying goes on, also at a false price. A liquidator repays a failing loan
            and takes its collateral; one who repays and finishes in one request goes through. A liquidator who keeps
            the debt goes through in a real crash, when every second source agrees, and only if the debt is still
            covered at the worst recent prices. <a href="#/door">Every step</a>
          </p>
          <div className="one-tx">
            <p className="tour-tag">One transaction</p>
            <ol>
              <li>
                <h3>A borrower asks the lock</h3>
                <p>The pool itself turns loans away.</p>
              </li>
              <li>
                <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
                  <path d="M10 15V10a7 7 0 0 1 14 0v5" fill="none" stroke="currentColor" strokeWidth="3" />
                  <rect x="5" y="15" width="24" height="16" rx="4" fill="currentColor" />
                </svg>
                <h3>The lock checks the price</h3>
                <p>
                  Against the {door.records} prices before it, and against a second source.
                  {worst && " Then it counts at the worst of all these prices."}
                </p>
              </li>
              <li>
                <h3>Normal: lent</h3>
                <p>The pool opens for this one loan and closes again.</p>
              </li>
              <li>
                <h3>Jumped or missing: refused</h3>
                <p>Nothing moves.</p>
              </li>
            </ol>
          </div>
        </section>
      )}
      <WhoNeedsIt needs={story.needs as Needs | null} />
      <section className="story-section lead-story cant" id="where-it-loses">
        <div>
          <p className="tour-tag">The lock</p>
          <h2>Where it loses</h2>
        </div>
        <div>
          <p>
            It is beaten by <a href="#/limits">a lie that lasts 95 minutes</a>, and by two price sources that lie
            together from the start. Test network only, unaudited. 0 outside users.
          </p>
          <dl>
            {cant.map(([what, text]) => (
              <div key={what}>
                <dt>{what}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
          <a href="#/limits">
            Every limit <Arrow />
          </a>
        </div>
      </section>
      <section className="story-section qa">
        <div>
          <p className="tour-tag">Before you ask</p>
          <h2>Hard questions</h2>
        </div>
        <div>
          {HARD.map(([q, a]) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </section>
      <section className="story-section last">
        <div className="choices">
          <a className="second" href="#/price">
            Check a price <Arrow />
          </a>
          <a className="second" href="#/plan">
            Test your pool plan <Arrow />
          </a>
          <a className="second" href="#/run">
            Run it yourself <Arrow />
          </a>
        </div>
        <p className="fine">
          Any contract that pays out by a price can <a href="#/app">ask the same check first</a>, in one line after a
          short setup. Or <a href="#/copy">attack a copy of a real pool</a>.
        </p>
        <p className="fine">
          We tried other things first. <a href="#/earlier">Earlier versions</a>. <a href="#/archive">More</a>: every
          other page.
        </p>
      </section>
    </>
  );
}
