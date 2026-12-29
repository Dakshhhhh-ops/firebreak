import { useEffect, useRef, useState } from "react";
import incident from "../generated/incident.json";
import story from "../generated/story.json";
import type { Deployment, Incident, Replay } from "../lib/data";
import { oneOnOne, race } from "../lib/race";
import { usdShort } from "../lib/format";
import { Breaker } from "./Breaker";
import { Arrow, Play } from "./Story";

const steps = (story.deployment as unknown as Deployment | null)?.scenario?.steps ?? [];
const purchase = incident as Incident | null;
const history = story.replay as unknown as Replay | null;
const pair = race?.february;
const repo = "https://github.com/Dakshhhhh-ops/firebreak";
const cases = [
  [
    "46c95432",
    "Normal",
    "A false alarm fails.",
    "Anyone can ask for a stop. The contract reads the price feed itself. At a normal price it rejects the request.",
    "Price normal",
    "Trigger refused",
    "Loans open",
  ],
  [
    "d2abd1aa",
    "Shadow",
    "A price jumps 100×.",
    "We staged a jump from 1.057 to 106.74. In Shadow mode the policy records the incident and leaves borrowing open.",
    "Price spike",
    "Record only",
    "Loans open",
  ],
  [
    "0e03b418",
    "Trigger",
    "The emergency stop trips.",
    "The owners switch the policy to Active. An outside caller requests another check. The stop pauses new loans.",
    "Price spike",
    "Stop approved",
    "Loans paused",
  ],
  [
    "28db3de8",
    "Borrow",
    "50,000 tUSDC refused.",
    "The loan passed simulation before the stop. After the stop, Blend rejected it with error #1206.",
    "Loan request",
    "New loans paused",
    "Loan refused",
  ],
  [
    "e8b6aeea",
    "Exit",
    "A supplier gets out.",
    "The supplier withdrew 1,000 tUSDC while borrowing stayed paused. A borrower also repaid 1 tUSDC in the next transaction.",
    "Withdrawal",
    "New loans paused",
    "Funds sent",
  ],
  [
    "4ab04a38",
    "Recover",
    "Borrowing reopens.",
    "Nothing reopens by itself. Anyone can reopen the pool after six normal prices and about 30 minutes. An outside caller did, and a new loan of 10 tUSDC went through.",
    "6 clean rounds",
    "Hold satisfied",
    "Loans open",
  ],
] as const;
// Pin each chapter to a specific staged transaction. A replacement deployment
// must not silently relabel the example with a different receipt.
const records = cases.map(([prefix]) => {
  const matches = steps.filter((s) => s.tx?.hash.startsWith(prefix));
  return matches.length === 1 ? matches[0] : undefined;
});
const questions = [
  [
    "What if the loan lands first?",
    `A later stop cannot undo a loan. In one-on-one testnet trials, ${oneOnOne ?? "the ordering varied"}. The lock checks the price inside the loan. Where the owners can only set the pool's status, it needs a second small contract. It still fails if both of its sources report false prices.`,
    "Inspect the race",
    "#/evidence/prepared",
  ],
  [
    "Can repeated alarms lock a pool?",
    "A duplicate trigger cannot extend the original hold. Three openings in an hour flag a review. Persistent bad prices can still restrict borrowing, so the watcher escalates to operators instead of reopening on a timer.",
    "Read the limits",
    "#/limits",
  ],
  [
    "What happens when a watcher goes offline?",
    "A second watcher can request the same check. We alternated outages across 20 cycles in one local test process. After restart the watcher fills gaps in its SQLite journal from the contract and resumes notices.",
    "Read the recovery procedure",
    repo + "/blob/main/docs/OPERATIONS.md",
  ],
  [
    "What if two prices agree but nobody will buy?",
    "Then Firebreak doesn't notice. It compares prices. It doesn't measure how much can be sold at them.",
    "Read the limits",
    "#/limits",
  ],
];
const indexOfStep = (i: number) => (i + cases.length) % cases.length;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Our first try. Until 28 December 2026 this was most of the start page, so #/overview/dry-run leads here too. */
export function Stop({ arg }: { arg: string }) {
  const [step, setStep] = useState(0);
  const [play, setPlay] = useState(false);
  const [hover, setHover] = useState(false);
  const [visible, setVisible] = useState(false);
  const tour = useRef<HTMLElement>(null);
  const drag = useRef<number | null>(null);
  function seek(n: number) {
    setPlay(false);
    setStep(indexOfStep(n));
  }
  function begin() {
    setStep(0);
    setPlay(!reduced());
    tour.current?.focus({ preventScroll: true });
    tour.current?.scrollIntoView({ block: "center", behavior: reduced() ? "instant" : "smooth" });
  }
  useEffect(() => {
    if (arg === "dry-run") tour.current?.scrollIntoView({ block: "center" });
  }, [arg]);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.25 });
    if (tour.current) observer.observe(tour.current);
    const pause = () => setPlay(false);
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    motion.addEventListener("change", pause);
    document.addEventListener("visibilitychange", pause);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", pause);
      document.removeEventListener("visibilitychange", pause);
    };
  }, []);
  useEffect(() => {
    if (!play || !visible || hover) return;
    const t = setTimeout(() => {
      if (step === cases.length - 1) setPlay(false);
      else setStep(step + 1);
    }, 4800);
    return () => clearTimeout(t);
  }, [play, step, visible, hover]);
  const [, , title, copy, input, decision, output] = cases[step];
  const record = records[step];
  const stopped = step >= 2 && step <= 4;
  return (
    <>
      <header className="story-section lead-story">
        <div>
          <p className="tour-tag">Our first try</p>
          <h1>The emergency stop, for pools that want no lock</h1>
        </div>
        <div>
          <p>
            Anyone can ask our contract to check the price. If it has jumped, new loans stop for everybody. That is a
            race, and the attacker can win it.
          </p>
          <p>
            So we built <a href="#/door">the lock</a>, which checks the price inside the loan. A pool can have one of
            the two, not both.
          </p>
        </div>
      </header>
      {pair && (
        <section className="comparison" aria-label="Recorded testnet comparison">
          <div>
            <p className="tour-tag">Emergency stop · Testnet</p>
            <h2>
              Same price spike. <br />
              Two lending pools.
            </h2>
          </div>
          <div>
            <span>Blend’s check alone</span>
            <strong>
              {pair.paid_with_check_only}
              <small> / {pair.rounds}</small>
            </strong>{" "}
            bad loans paid out
          </div>
          <div>
            <span>Blend + our stop</span>
            <strong>
              {pair.paid_with_firebreak}
              <small> / {pair.rounds}</small>
            </strong>{" "}
            bad loans paid out
          </div>
          <div>
            <p>
              Blend rejected the first price spike for one round. Without that head start,{" "}
              {oneOnOne ?? "the loan can land first"}.
            </p>
            <a href="#/evidence/prepared">
              See the trials <Arrow />
            </a>
            <button onClick={begin}>
              <Play />
              Play dry run
            </button>
          </div>
        </section>
      )}
      <section
        ref={tour}
        tabIndex={-1}
        className="walk"
        aria-label="Firebreak dry run"
        aria-roledescription="carousel"
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            seek(step + (e.key === "ArrowLeft" ? -1 : 1));
          }
        }}
        onFocus={(e) => {
          if (e.target !== tour.current && !e.target.closest(".transport")) setPlay(false);
        }}
      >
        <div className="tour-strip">
          <span className="tour-tag">Emergency stop dry run</span>
          <span>Recorded testnet · No transactions sent</span>
        </div>
        <div
          className="scene"
          onPointerMove={(e) => {
            if (e.pointerType === "mouse" && (e.movementX || e.movementY)) setHover(true);
          }}
          onPointerLeave={() => setHover(false)}
          onPointerDown={(e) => {
            drag.current = e.clientX;
            if (!(e.target as Element).closest("a")) e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
          onPointerUp={(e) => {
            if (drag.current !== null && Math.abs(e.clientX - drag.current) > 50)
              seek(step + (e.clientX < drag.current ? 1 : -1));
            drag.current = null;
          }}
        >
          <div className="story-copy" aria-live={play ? "off" : "polite"} aria-atomic="true">
            <p className="tour-tag">
              0{step + 1} / 0{cases.length} &nbsp; {cases[step][1]}
            </p>
            <h2>{title}</h2>
            <p>{copy}</p>
            {record ? (
              <a href={"https://stellar.expert/explorer/testnet/tx/" + record.tx.hash} target="_blank" rel="noreferrer">
                Ledger {record.tx.ledger.toLocaleString("en-US")} · {record.tx.hash.slice(0, 8)} ↗
              </a>
            ) : (
              <span>Recorded receipt unavailable</span>
            )}
          </div>
          <div
            role="group"
            className={"flow" + (step === 3 || step === 2 ? " braking" : "")}
            aria-label="Decision flow"
          >
            <div className="route" key={step}>
              <b>{input}</b>
              <i />
              <b>{output}</b>
            </div>
            <Breaker engaged={stopped} />
            <strong>{decision}</strong>
          </div>
        </div>
        <div className="tour-controls">
          <button
            className="transport"
            aria-label={play ? "Pause dry run" : "Play steps"}
            onClick={() => {
              setHover(false);
              if (!play && step === cases.length - 1) setStep(0);
              setPlay(!play);
            }}
          >
            {play ? "Ⅱ" : <Play />}
          </button>
          <div className="chapters">
            {cases.map(([, name], i) => (
              <button
                key={name}
                aria-current={step === i ? "step" : undefined}
                aria-label={"Step " + (i + 1) + " " + name}
                onClick={() => seek(i)}
              >
                <span>{name}</span>
              </button>
            ))}
          </div>
          <button aria-label="Previous step" onClick={() => seek(step - 1)}>
            <Arrow back />
          </button>
          <button aria-label="Next step" onClick={() => seek(step + 1)}>
            <Arrow />
          </button>
        </div>
      </section>
      <section className="story-section lead-story">
        <div>
          <p className="tour-tag">YieldBlox · 22 Feb 2026</p>
          <h2>How much time did the pool have?</h2>
        </div>
        <div>
          {purchase && history && (
            <p>
              A {purchase.cost_usdc.toFixed(2)} USDC trade pushed the reported price of USTRY from{" "}
              {purchase.price_before.toFixed(2)} to {purchase.price.toFixed(2)}. YieldBlox lent{" "}
              {usdShort(history.borrowed_usd_without_firebreak)} against inflated collateral.
            </p>
          )}
          <p>
            The first loan came {history?.starts.first_bad_round.seconds_to_each_borrow[0] ?? 328} seconds after the
            first bad reading, just {history?.starts.accepted_round.seconds_to_each_borrow[0] ?? 23} seconds after the
            pool accepted it. Move the stop in the reconstruction to see which loans still go through.
          </p>
          <a href="#/replay">
            Try the timing slider <Arrow />
          </a>
        </div>
      </section>
      <section className="story-section schema">
        <p className="tour-tag">Emergency stop flow</p>
        <h2>Who can stop a loan?</h2>
        <p>
          Anyone can request a check. The owners set the rule and decide when to activate it. The Soroban contract reads
          the feed and checks the price against earlier readings. A breach in Shadow mode only creates a record. In
          Active mode the emergency stop can pause borrowing across the pool.
        </p>
        <a className="chart-link" href="/decision.svg" target="_blank" rel="noreferrer">
          <img
            loading="lazy"
            width="1080"
            height="420"
            src="/decision.svg"
            alt="Expand the diagram of normal, Shadow and Active decisions, including recovery after the minimum hold and six clean prices."
          />
        </a>
        <div className="choices">
          <a href="#/policy">
            Try a policy <Arrow />
          </a>
          <a href="#/live">
            Open live testnet <Arrow />
          </a>
        </div>
      </section>
      <section className="story-section qa">
        <div>
          <p className="tour-tag">Emergency stop</p>
          <h2>What could go wrong?</h2>
        </div>
        <div>
          {questions.map(([question, answer, label, url], i) => (
            <details key={question} open={i === 0}>
              <summary>{question}</summary>
              <p>{answer}</p>
              <a href={url}>
                {label} <Arrow />
              </a>
            </details>
          ))}
        </div>
      </section>
    </>
  );
}
