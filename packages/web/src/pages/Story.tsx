import type { ReactNode } from "react";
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
export const Arrow = ({back=false}:{back?:boolean}) => <svg width="20" height="20" viewBox="0 0 20 20" style={{ transform:back?"rotate(180deg)":"" }} aria-hidden="true"><path d="M2 10h15m-7-7 7 7-7 7" stroke="currentColor" strokeWidth="1.7" fill="none"/></svg>;
export const Play = () => <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1.5v13L14 8Z" fill="currentColor"/></svg>;
export function Story() {
  return <>
    <section className="intro">
      <div className="pitch">
        <p className="tour-tag"><svg width="26" height="26" viewBox="0 0 28 28" aria-hidden="true"><path stroke="currentColor" fill="none" strokeWidth="2" d="M2 16 26 4M2 24 26 12M4 15A10 10 0 0 1 19 5M24 13A10 10 0 0 1 9 23"/></svg>Stellar Hacks <span>/</span> Full Orbit</p>
        <h1>Thieves fake a price to borrow millions. Firebreak checks it before the money leaves.</h1>
        <p className="deck">To borrow from a lending pool, you leave something valuable as security, called collateral. If its price is faked, the pool lends far more than it is worth. In February that took {usdShort(story.replay!.borrowed_usd_without_firebreak)} from one pool on Stellar.</p>
        <p className="deck">Firebreak is a lock for such pools. Inside each loan it compares two price sources and looks at the last 20 prices. <a href={file + "docs/DOOR.md#limits"}>Set up as we describe</a>, the pool refuses any loan that <a href={file + "docs/DOOR-ATTACKS.md#past-the-lock"}>goes around the lock</a>.</p>
        <p className="deck">It can't freeze a pool in a crash: people can always repay, and liquidations go on. So a liquidation at a false price stays possible, too.</p>
        <div className="choices">
          <a className="launch" href="#/rob">Try to steal from it <Arrow/></a>
          <a className="second" href="#/copy"><Play/>Attack a copy of a real pool</a>
        </div>
        <p className="fine"><b>Pretend money, no wallet.</b> Or <a href="#/rob/play">let the page play it all</a>. Test network only, unaudited, used by no pool, and <a href="#/limits">some lies get through</a>.</p>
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
    <section className="story-section last"><div className="choices"><a className="second" href="#/run">Run it yourself <Arrow/></a><a className="second" href="#/plan">Opening a pool? Test your plan <Arrow/></a><a className="second" href="#/check">Own a pool? Check it <Arrow/></a></div>
      <p className="fine">We tried other things first. <a href="#/earlier">Earlier versions</a></p></section>
  </>;
}
