import { useEffect, useRef, useState } from "react";
import incident from "../generated/incident.json";
import story from "../generated/story.json";
import type { Deployment, Incident, Replay } from "../lib/data";
import { oneOnOne, race } from "../lib/race";
import { usd, usdShort } from "../lib/format";
import { AttackCount } from "./AttackCount";
import { Breaker } from "./Breaker";
import { type Needs, WhoNeedsIt } from "./WhoNeedsIt";

const steps = (story.deployment as unknown as Deployment | null)?.scenario?.steps ?? [];
const purchase = incident as Incident | null;
const history = story.replay as unknown as Replay | null;
const pair = race?.february;
const door = story.door as { without: number; with: number; both_false?: number } | null;
const repo = "https://github.com/Dakshhhhh-ops/firebreak";
const code = repo + "/tree/main/";
const cases = [
  ["46c95432","Normal","A false alarm fails.","Anyone can ask for a stop. The contract reads the price feed itself. At a normal price it rejects the request.", "Price normal","Trigger refused","Loans open"],
  ["d2abd1aa","Shadow","A price jumps 100×.","We staged a jump from 1.057 to 106.74. In Shadow mode the policy records the incident and leaves borrowing open.", "Price spike","Record only","Loans open"],
  ["0e03b418","Trigger","The emergency stop trips.","The owners switch the policy to Active. An outside caller requests another check. The stop pauses new loans.", "Price spike","Stop approved","Loans paused"],
  ["28db3de8","Borrow","50,000 tUSDC refused.","The loan passed simulation before the stop. After the stop, Blend rejected it with error #1206.", "Loan request","New loans paused","Loan refused"],
  ["e8b6aeea","Exit","A supplier gets out.","The supplier withdrew 1,000 tUSDC while borrowing stayed paused. A borrower also repaid 1 tUSDC in the next transaction.", "Withdrawal","New loans paused","Funds sent"],
  ["4ab04a38","Recover","Borrowing reopens.","Nothing reopens by itself. Anyone can reopen the pool after six normal prices and about 30 minutes. An outside caller did, and a new loan of 10 tUSDC went through.", "6 clean rounds","Hold satisfied","Loans open"],
] as const;
// Pin each chapter to a specific staged transaction. A replacement deployment
// must not silently relabel the example with a different receipt.
const records = cases.map(([prefix]) => {
  const matches = steps.filter(s => s.tx?.hash.startsWith(prefix));
  return matches.length === 1 ? matches[0] : undefined;
});
const audiences = [
  ["Pool owners","Choose a rule, test it in Shadow mode and see who needs to sign before it can stop borrowing.","Check a pool","#/check"],
  ["Lenders & borrowers","See which actions stayed available during a stop. Check the network receipts for yourself.","Verify the claims","#/proof"],
  ["Protocol developers","Read the Soroban contracts, run the local Blend tests and compare the emergency stop with a price check inside the loan.","Open the contracts",code+"contracts"],
];
const questions = [
  ["What if the loan lands first?",`A later stop cannot undo a loan. In one-on-one testnet trials, ${oneOnOne ?? "the ordering varied"}. The price door checks prices inside the loan on testnet. It needs full pool administration and can still fail if both sources report false prices.`,"Inspect the race","#/evidence/prepared"],
  ["Can repeated alarms lock a pool?", "A duplicate trigger cannot extend the original hold. Three openings in an hour flag a review. Persistent bad prices can still restrict borrowing, so the watcher escalates to operators instead of reopening on a timer.","Read the limits","#/limits"],
  ["What happens when a watcher goes offline?", "A second watcher can request the same check. We alternated outages across 20 cycles in one local test process. After restart the watcher fills gaps in its SQLite journal from the contract and resumes notices.","Read the recovery procedure",repo+"/blob/main/docs/OPERATIONS.md"],
  ["What if two prices agree but nobody will buy?", "Then Firebreak doesn't notice. It compares prices. It doesn't measure how much can be sold at them.","Read the limits","#/limits"],
];
const Arrow = ({back=false}:{back?:boolean}) => <svg width="20" height="20" viewBox="0 0 20 20" style={{ transform:back?"rotate(180deg)":"" }} aria-hidden="true"><path d="M2 10h15m-7-7 7 7-7 7" stroke="currentColor" strokeWidth="1.7" fill="none"/></svg>;
const Play = () => <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1.5v13L14 8Z" fill="currentColor"/></svg>;
const indexOfStep = (i:number) => (i + cases.length) % cases.length;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Story({arg}:{arg:string}) {
  const [step, setStep] = useState(0);
  const [play, setPlay] = useState(false);
  const [hover, setHover] = useState(false);
  const [visible, setVisible] = useState(false);
  const tour = useRef<HTMLElement>(null);
  const drag = useRef<number | null>(null);
  function seek(n:number) { setPlay(false); setStep(indexOfStep(n)); }
  function begin() {
    setStep(0);
    setPlay(!reduced());
    tour.current?.focus({preventScroll:true});
    tour.current?.scrollIntoView({block:"center", behavior: reduced()?"instant":"smooth"});
  }
  useEffect(() => {
    if (arg==="dry-run") tour.current?.scrollIntoView({block:"center"});
  }, [arg]);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {threshold:.25});
    if (tour.current) observer.observe(tour.current);
    const pause = () => setPlay(false);
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    motion.addEventListener("change",pause);
    document.addEventListener("visibilitychange",pause);
    return () => { observer.disconnect(); motion.removeEventListener("change",pause); document.removeEventListener("visibilitychange",pause); };
  }, []);
  useEffect(() => {
    if (!play || !visible || hover) return;
    const t = setTimeout(() => {
      if (step===cases.length-1) setPlay(false);
      else setStep(step+1);
    },4800);
    return () => clearTimeout(t);
  }, [play,step,visible,hover]);
  const [, ,title,copy,input,decision,output] = cases[step];
  const record = records[step];
  const stopped = step>=2 && step<=4;
  return <>
    <section className="intro">
      <div className="pitch">
        <p className="tour-tag"><svg width="26" height="26" viewBox="0 0 28 28" aria-hidden="true"><path stroke="currentColor" fill="none" strokeWidth="2" d="M2 16 26 4M2 24 26 12M4 15A10 10 0 0 1 19 5M24 13A10 10 0 0 1 9 23"/></svg>Stellar Hacks <span>/</span> Full Orbit</p>
        <h1>This pool checks the price before it lends.</h1>
        <p className="deck">Blend pools lend money on Stellar.{history && ` In February a false price let one attacker borrow about ${usdShort(history.borrowed_usd_without_firebreak)} from one of them.`}</p>
        <p className="deck">With Firebreak, price check and loan are one transaction. If the price has jumped past the owners' limit, nothing is lent.</p>
        <div className="choices">
          <a className="launch" href="#/door">Try to rob both pools <Arrow/></a>
          <a className="second" href="#/replay/play"><Play/>Play the recorded attack</a>
        </div>
        <p className="fine">Testnet only <span>·</span> Unaudited <span>·</span> No wallet needed</p>
        <AttackCount/>
      </div>
      <div className="device"><Breaker engaged={false}/></div>
    </section>
    {door && <>
      <section className="comparison" aria-label="Recorded loans with and without the price door">
        <div><p className="tour-tag">Price door · Testnet</p><h2>One attack. <br/>Two lending pools.</h2></div>
        <div><span>Without Firebreak</span><strong>{usd(door.without)}</strong> paid out</div>
        <div><span>With Firebreak</span><strong>{usd(door.with)}</strong> paid out</div>
        <div><p>A lock on the pool that opens only for a checked price.{!!door.both_false && <> With both of its price sources false, it paid too: {usd(door.both_false)}.</>}</p><a href="#/door">See every loan <Arrow/></a></div>
      </section>
      <p className="fine">The price door alone needs a pool whose owners have every right. A pool with owners who can only set its status needs a second small contract, and <a href="#/door/open-pools">it stops less there</a>. No pool can have both the door and our emergency stop.</p>
    </>}
    {pair && <section className="comparison" aria-label="Recorded testnet comparison">
      <div><p className="tour-tag">Emergency stop · Testnet</p><h2>Same price spike. <br/>Two lending pools.</h2></div>
      <div><span>Blend’s check alone</span><strong>{pair.paid_with_check_only}<small> / {pair.rounds}</small></strong> bad loans paid out</div>
      <div><span>Blend + our stop</span><strong>{pair.paid_with_firebreak}<small> / {pair.rounds}</small></strong> bad loans paid out</div>
      <div><p>Blend rejected the first price spike for one round. Without that head start, {oneOnOne ?? "the loan can land first"}.</p><a href="#/evidence/prepared">See the trials <Arrow/></a><button onClick={begin}><Play/>Play dry run</button></div>
    </section>}
    <section ref={tour} tabIndex={-1} className="walk" aria-label="Firebreak dry run" aria-roledescription="carousel"
      onKeyDown={e=>{if(e.key==="ArrowLeft" || e.key==="ArrowRight") {e.preventDefault(); seek(step+(e.key==="ArrowLeft"?-1:1));}}}
      onFocus={e=>{if(e.target!==tour.current && !e.target.closest(".transport")) setPlay(false);}}>
      <div className="tour-strip"><span className="tour-tag">Emergency stop dry run</span><span>Recorded testnet · No transactions sent</span></div>
      <div className="scene" onPointerMove={e=>{if(e.pointerType==="mouse") setHover(true);}} onPointerLeave={()=>setHover(false)}
        onPointerDown={e=>{drag.current=e.clientX; if (!(e.target as Element).closest("a")) e.currentTarget.setPointerCapture(e.pointerId);}}
        onPointerCancel={()=>{drag.current=null;}}
        onPointerUp={e=>{if(drag.current!==null && Math.abs(e.clientX-drag.current)>50) seek(step+(e.clientX<drag.current?1:-1));drag.current=null;}}>
        <div className="story-copy" aria-live={play?"off":"polite"} aria-atomic="true">
          <p className="tour-tag">0{step+1} / 0{cases.length} &nbsp; {cases[step][1]}</p>
          <h2>{title}</h2><p>{copy}</p>
          {record ? <a href={"https://stellar.expert/explorer/testnet/tx/"+record.tx.hash} target="_blank" rel="noreferrer">Ledger {record.tx.ledger.toLocaleString("en-US")} · {record.tx.hash.slice(0,8)} ↗</a> : <span>Recorded receipt unavailable</span>}
        </div>
        <div className={"flow"+(step===3 || step===2?" braking":"")} aria-label="Decision flow">
          <div className="route" key={step}><b>{input}</b><i/><b>{output}</b></div>
          <Breaker engaged={stopped}/>
          <strong>{decision}</strong>
        </div>
      </div>
      <div className="tour-controls">
        <button className="transport" aria-label={play?"Pause dry run":"Play steps"} onClick={()=>{setHover(false); if(!play && step===cases.length-1) setStep(0); setPlay(!play);}}>{play?"Ⅱ":<Play/>}</button>
        <div className="chapters">{cases.map(([,name],i)=><button key={name} aria-current={step===i?"step":undefined} aria-label={"Step "+(i+1)+" "+name} onClick={()=>seek(i)}><span>{name}</span></button>)}</div>
        <button aria-label="Previous step" onClick={()=>seek(step-1)}><Arrow back/></button>
        <button aria-label="Next step" onClick={()=>seek(step+1)}><Arrow/></button>
      </div>
    </section>
    <WhoNeedsIt needs={story.needs as Needs | null}/>
    <section className="story-section lead-story"><div><p className="tour-tag">YieldBlox · 22 Feb 2026</p><h2>How much time did the pool have?</h2></div>
      <div>{purchase && history && <p>A {purchase.cost_usdc.toFixed(2)} USDC trade pushed the reported price of USTRY from {purchase.price_before.toFixed(2)} to {purchase.price.toFixed(2)}. YieldBlox lent {usdShort(history.borrowed_usd_without_firebreak)} against inflated collateral.</p>}
      <p>The first loan came {history?.starts.first_bad_round.seconds_to_each_borrow[0] ?? 328} seconds after the first bad reading, just {history?.starts.accepted_round.seconds_to_each_borrow[0] ?? 23} seconds after the pool accepted it. Move the stop in the reconstruction to see which loans still go through.</p>
      <a href="#/replay">Try the timing slider <Arrow/></a></div>
    </section>
    <section className="story-section schema">
      <p className="tour-tag">Emergency stop flow</p>
      <h2>Who can stop a loan?</h2>
      <p>Anyone can request a check. The owners set the rule and decide when to activate it. The Soroban contract reads the feed and checks the price against earlier readings. A breach in Shadow mode only creates a record. In Active mode the emergency stop can pause borrowing across the pool.</p>
      <a className="chart-link" href="/decision.svg" target="_blank" rel="noreferrer">
        <img loading="lazy" width="1080" height="420" src="/decision.svg" alt="Expand the diagram of normal, Shadow and Active decisions, including recovery after the minimum hold and six clean prices."/>
      </a>
      <div className="choices"><a href="#/door">Explore the price door <Arrow/></a><a href="#/policy">Try a policy <Arrow/></a><a href="#/live">Open live testnet <Arrow/></a></div>
    </section>
    <section className="story-section roles"><p className="tour-tag">Pool tools</p><h2>Who can use Firebreak?</h2>
      <div>{audiences.map(([name,body,label,url])=><article key={name}><h3>{name}</h3><p>{body}</p><a href={url}>{label}<Arrow/></a></article>)}</div>
    </section>
    <section className="story-section qa"><div><p className="tour-tag">Engineering decisions</p><h2>What could go wrong?</h2></div>
      <div>{questions.map(([question,answer,label,url],i)=><details key={question} open={i===0}><summary>{question}</summary><p>{answer}</p><a href={url}>{label} <Arrow/></a></details>)}</div>
    </section>
    <section className="story-section next"><p className="tour-tag">Road ahead</p><h2>From testnet to a pool pilot.</h2>
      <ol><li><b>Verify reliability</b>Run independent watchers on separate hosts and RPC providers. Measure missed incidents and confirmation time.</li>
      <li><b>Validate the market data</b>Test independent price sources, stale quotes and disappearing depth. Publish false alarms for each asset.</li>
      <li><b>Rehearse with owners</b>Seek independent review and a governance-approved Shadow pilot. Test exits and rollback before considering enforcement.</li></ol>
      <a href="#/limits">Read the current limits <Arrow/></a>
    </section>
  </>;
}
