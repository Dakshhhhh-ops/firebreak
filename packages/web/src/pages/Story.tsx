import type { ReactNode } from "react";
import choiceJson from "../generated/choice.json";
import story from "../generated/story.json";
import worstJson from "../generated/worst.json";
import { worstStory } from "../lib/door";
import { usdShort } from "../lib/format";
import { StartNumbers } from "./AttackCount";
import { TryLie } from "./TryLie";
import { type Needs, WhoNeedsIt } from "./WhoNeedsIt";

const door = story.door as { records: number } | null;
const { copies } = story, worst = worstStory(worstJson);
const repo = "https://github.com/Dakshhhhh-ops/firebreak";
const file = repo + "/blob/main/";
const cant: [string, ReactNode][] = [
  [worst ? "Two price sources that keep lying get through." : "Two wrong price sources get through.", "So does a price pushed up slowly. Then only a ceiling on what may leave in an hour is left."],
  ["It refuses some honest loans.", copies && <>Of {copies.stayed_open} real loans, repeated on <a href={file + "docs/REHEARSAL.md"}>copies of two pools</a> without their teams, it refuses {copies.refused + (worst && story.new_lock ? story.new_lock.by_rule : 0)}: {copies.refused} at a ceiling of {copies.ceiling_pct}% of an asset's deposits{worst && story.new_lock && <>, {story.new_lock.by_rule} because of the last 20 prices</>}.</>],
  ["At pools already open, collateral can leave.", "Where the owners can only set the pool's status, people in debt can still take it out at a false price."],
  ["No audit, no user.", "Nobody outside has audited it, and no pool uses it."],
];
const two = (choiceJson as Record<string, Record<string, { left: number }>> | null)?.two;
const HARD: [string, ReactNode][] = [
  ["Why not just a better price feed?", <>A feed that reads three sources follows two that lie.{two && <> In <a href={file + "docs/WHY-NOT-A-FEED.md#with-three-sources"}>our simulation</a> of two such hours, a pool lost {usdShort(two.three.left)} with such a feed and {usdShort(two.lock.left)} with the lock, there without its second check.</>} The lock's hourly ceiling kept the loss smaller. Use a feed with three sources as well: it stops a single lie more cheaply, and no app has to change.</>],
  ["Who pays?", <>Nobody yet. On the main network the lock would cost a new pool <a href={file + "docs/NEW-POOL.md#what-it-costs"}>about 235 XLM in the first year</a>, without insurance and audit. A loan costs <a href={file + "eval/lock-bill.md"}>about 0.02 US cents more</a>, measured on the test network.</>],
  ["Why not wait for an audit?", <>Do wait, with real money. But <a href="#/plan">test your plan</a> now: that touches no pool, and the price source can't be changed later.</>],
];
export const Arrow = ({back=false}:{back?:boolean}) => <svg width="20" height="20" viewBox="0 0 20 20" style={{ transform:back?"rotate(180deg)":"" }} aria-hidden="true"><path d="M2 10h15m-7-7 7 7-7 7" stroke="currentColor" strokeWidth="1.7" fill="none"/></svg>;
export const Play = () => <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1.5v13L14 8Z" fill="currentColor"/></svg>;
export function Story() {
  return <>
    <section className="intro">
      <div className="pitch">
        <p className="tour-tag"><svg width="26" height="26" viewBox="0 0 28 28" aria-hidden="true"><path stroke="currentColor" fill="none" strokeWidth="2" d="M2 16 26 4M2 24 26 12M4 15A10 10 0 0 1 19 5M24 13A10 10 0 0 1 9 23"/></svg>Stellar Hacks <span>/</span> Full Orbit</p>
        <h1>Thieves fake a price to borrow millions. Firebreak checks it before the money leaves.</h1>
        <p className="deck"><b>One false price, on 22 February 2026, took {usdShort(story.replay!.borrowed_usd_without_firebreak)} from one pool on Stellar.</b> To borrow from a lending pool, you leave something valuable as security, called collateral. If its price is faked, the pool lends far more than it is worth.</p>
        <p className="deck">Firebreak is a lock for such pools. Inside each loan it compares two price sources and looks at the last 20 prices. <a href={file + "docs/DOOR.md#limits"}>Set up as we describe</a>, the pool refuses any loan that <a href={file + "docs/DOOR-ATTACKS.md#past-the-lock"}>goes around the lock</a>.</p>
        <p className="deck">It can't freeze a pool: repaying and liquidations go on, also at a false price.</p>
        <p className="deck"><b>For the team about to open a lending pool on Blend's code.</b> Test your plan today.</p>
        <div className="choices">
          <a className="launch" href="#/plan">Test your pool plan <Arrow/></a>
          <a className="second" href="#/rob">Try to steal from it <Arrow/></a>
        </div>
        <p className="fine"><b>Pretend money, no wallet.</b> <a href="#/rob/play">Play it all for me</a>, or <a href="#/copy">attack a copy of a real pool</a>. Nobody outside uses it, and nobody has asked for it. Test network only, unaudited, and <a href="#/limits">some lies get through</a>.</p>
      </div>
      <TryLie/>
      <div className="numbers"><StartNumbers/></div>
    </section>
    {door && <section className="story-section how"><p className="tour-tag">The lock</p><h2>How does it work?</h2>
      <p>What is new: Firebreak uses the pool's own minimum-collateral setting as a switch. So a running pool gets a price check it was never built for, and Blend's code stays as it is.</p>
      <div className="one-tx"><p className="tour-tag">One transaction</p>
        <ol>
          <li><h3>A borrower asks the lock</h3><p>The pool itself turns loans away.</p></li>
          <li><svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true"><path d="M10 15V10a7 7 0 0 1 14 0v5" fill="none" stroke="currentColor" strokeWidth="3"/><rect x="5" y="15" width="24" height="16" rx="4" fill="currentColor"/></svg>
            <h3>The lock checks the price</h3><p>Against the {door.records} prices before it, and against a second source.{worst && " Then it counts at the worst of all these prices."}</p></li>
          <li><h3>Normal: lent</h3><p>The pool opens for this one loan and closes again.</p></li>
          <li><h3>Jumped or missing: refused</h3><p>Nothing moves.</p></li>
        </ol>
      </div>
    </section>}
    <WhoNeedsIt needs={story.needs as Needs | null}/>
    <section className="story-section lead-story cant"><div><p className="tour-tag">The lock</p><h2>What can't it do?</h2></div>
      <div><dl>{cant.map(([what,text])=><div key={what}><dt>{what}</dt><dd>{text}</dd></div>)}</dl><a href="#/limits">Every limit <Arrow/></a></div>
    </section>
    <section className="story-section qa"><div><p className="tour-tag">Before you ask</p><h2>Hard questions</h2></div>
      <div>{HARD.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
    </section>
    <section className="story-section last"><div className="choices"><a className="second" href="#/plan">Test your pool plan <Arrow/></a><a className="second" href="#/run">Run it yourself <Arrow/></a></div>
      <p className="fine">We tried other things first. <a href="#/earlier">Earlier versions</a></p></section>
  </>;
}
