import { lazy, type ReactNode, Suspense } from "react";
import choiceJson from "../generated/choice.json";
import story from "../generated/story.json";
import worstJson from "../generated/worst.json";
import { worstStory } from "../lib/door";
import { usdShort } from "../lib/format";
import { Table } from "../ui";
import { StartNumbers } from "./AttackCount";
import { Heartbeat } from "./Heartbeat";
import { SiteCheckLine } from "./SiteCheck";
import { CheckAnyPool, LiveNow } from "./LiveNow";
import { WatchLine } from "./WatchLine";
import { TryLie } from "./TryLie";
import { type Needs, WhoNeedsIt } from "./WhoNeedsIt";

// The start page's button loads with the thief page's code, after the page.
const Theft = lazy(() => import("./Rob").then((m) => ({ default: m.Theft })));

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
/** Who can use it, what with, and whose permission it needs. */
const LEVELS: [who: string, what: ReactNode, permission: string, stands: ReactNode][] = [
  [
    "Anyone",
    <code key="c">npx firebreak-check &lt;pool&gt;</code>,
    "Nobody's",
    <a key="k1" href={file + "packages/cli/README.md"}>
      Built
    </a>,
  ],
  [
    "Anyone, always on",
    <a key="k2" href="#/alarm">
      The lender alarm
    </a>,
    "Nobody's",
    <a key="k3" href="#/alarm">
      See it
    </a>,
  ],
  [
    "Any wallet or app",
    <a key="k4" href="#/app">
      Checks the price before it sends a user's loan
    </a>,
    "Only the app's own",
    <a key="k5" href={file + "deployments/testnet-any-app.json"}>
      Example run on testnet
    </a>,
  ],
  [
    "Pool owner",
    <a key="k6" href="#/rob">
      The lock
    </a>,
    "The owner's",
    <a key="k7" href={file + "deployments/testnet-worst-visitors.json"}>
      On testnet
    </a>,
  ],
];

/** The start page: one button that plays the whole theft, then who can use it. */
export function Story() {
  return (
    <section className="intro front" aria-labelledby="front">
      <div className="pitch">
        <p className="tour-tag">Everything here runs on Stellar's test network</p>
        <h1 id="front" className="headline">
          Firebreak refuses a loan when someone fakes the price.
        </h1>
        <p className="deck">
          One press, about a minute. This tab makes two test wallets and gets them free test money. Then it fakes a
          price and asks two equal pools for the same big loan. Only one has the lock. Every step is a real transaction
          you can open.
        </p>
        <Suspense
          fallback={
            <div className="theft">
              <div className="actions">
                <button className="primary" aria-disabled onPointerEnter={warm} onFocus={warm}>
                  Watch it stop a theft
                </button>
              </div>
            </div>
          }
        >
          <Theft />
        </Suspense>
        {/* The record is deployments/testnet-independent-check.json, which comes from another branch. */}
        <p className="fine">
          Also with a price source that isn't ours: Reflector's real test-network feed caught the same lie. The pool
          without the lock{" "}
          <a href="https://stellar.expert/explorer/testnet/tx/8cd8b1372381f4d269ab8814eb87117e47195452717a52f42146af938c67f821">
            paid
          </a>
          , the lock{" "}
          <a href="https://stellar.expert/explorer/testnet/tx/24de0a79fa1850a3211397922f41d3d4325643ea81c0e2935e931f122c4e7ca6">
            refused
          </a>
          .
        </p>
      </div>
      <div className="levels">
        <h2>Who can use it</h2>
        <Table label="Who can use it" stack>
          <thead>
            <tr>
              <th>Who</th>
              <th>What</th>
              <th>Whose permission</th>
              <th>Where it stands</th>
            </tr>
          </thead>
          <tbody>
            {LEVELS.map(([who, what, permission, stands]) => (
              <tr key={who}>
                <td className="lead">{who}</td>
                <td data-l="What">{what}</td>
                <td data-l="Whose permission">{permission}</td>
                <td data-l="Where it stands">{stands}</td>
              </tr>
            ))}
          </tbody>
        </Table>
        <p>
          Start alone today: check or watch any pool. Apps can protect their users without asking anyone. Pools get the
          full lock.
        </p>
        <p className="fine">
          <a href="#/archive">More evidence</a>
        </p>
      </div>
    </section>
  );
}

/** The story that was the start page until 31 December 2026: February's attack, the lock, where it loses. */
export function FullStory() {
  return (
    <>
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
          <h1 className="headline">
            Firebreak is a lock that a lending pool on Blend's code puts in front of its loans: when someone fakes a
            sudden price jump, the lock refuses the loan, and no money leaves the pool.
          </h1>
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
