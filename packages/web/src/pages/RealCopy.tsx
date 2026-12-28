// A false price on a copy of a real pool, without and with our lock. The copy runs in the visitor's browser: ../real.
import { type ReactNode, useEffect, useRef, useState } from "react";
import metaJson from "../generated/realmeta.json";
import { finish } from "../lib/done";
import { dateTime, int } from "../lib/format";
import { PageHead } from "../PageHead";
import type { Came, Copy } from "../real/copy";
import { ASKS, BRINGS, FALSE_ROUNDS, HONEST, type Lie, MINUTES, type Side, type Story, TAKES, TIMES } from "../real/scene";

export const POOL = "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO";
const FILE = "https://github.com/Dakshhhhh-ops/firebreak/blob/main/";
interface About { ledger: number; closed_at: number; supplied_usd: number; xlm: number }
const DATED = metaJson as About;
const LONG = (FALSE_ROUNDS.long - 1) * MINUTES;
export const LIES: Record<Lie, [name: string, says: string]> = {
  one: ["One price source lies", "The other one still tells the truth."],
  all: ["Every price source suddenly lies", "All the prices before that are true."],
  long: [`Every source has lied for ${LONG} minutes`, "No true price is left to look back at. This one beats our lock."],
  out: ["Somebody in debt takes their security out", "At a false price, straight at the pool. Our lock doesn't see it here."],
};
const ORDER = Object.keys(LIES) as Lie[];
const usd = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: n < 10 ? 4 : 0 })}`;

/** Why a request got nothing, in words. */
export function why({ answer }: Came): string {
  if (answer.ok) return "";
  if (answer.by === "lock") return answer.why === 2 ? "The lock refused: this price is abnormal" : answer.why === 3 ? "The lock refused: it can't judge this price" : `The lock refused, reason ${answer.why}`;
  if (answer.why === 8) return "The lock refused: at the worst of the last prices the security doesn't cover the loan";
  if (answer.why === 1205) return "The pool refused: the security doesn't cover the loan";
  if (answer.why === 1206) return "The pool refused: it is closed to everybody but the lock";
  return answer.why === null ? "The pool's own price rule refused such a jump" : `Refused with error ${answer.why}`;
}
/** What the lenders are short of, in dollars at the true price: the debt, less the security that is still there. */
export const lost = (s: Story, { honest, late }: Side) => (s.lie === "out" ? Math.max(0, honest.got - (BRINGS - late.got) * s.price) : Math.max(0, late.got - BRINGS * s.price));

/** One worker for the page. It keeps the files, so a second try starts at once. */
let worker: Worker | undefined;
function run(lie: Lie, books?: Copy): Promise<Story> {
  worker ??= new Worker(new URL("../real/worker.ts", import.meta.url), { type: "module" });
  const w = worker;
  return new Promise((yes, no) => {
    const fail = (m: string) => { w.terminate(); worker = undefined; no(new Error(m)); };
    w.onmessage = ({ data }: MessageEvent<{ story?: Story; trouble?: string }>) => (data.story ? yes(data.story) : fail(data.trouble!));
    w.onerror = (e) => { e.preventDefault(); fail("This browser could not run the copy."); };
    w.postMessage({ lie, books });
  });
}

/** The page tells a story: an honest loan, then a false price that the pool itself falls for. */
const fits = (s: Story) => [s.open.honest, s.lock.honest, s.open.late].every((c) => c.answer.ok);

/** Rows of the result that are to be seen: honest loan, first false price, last one. */
const ROWS = 3, PAUSE = 900;

export function TryCopy({ alone }: { /** On a page of its own, whose headline names it. */ alone?: boolean }) {
  const [lie, setLie] = useState<Lie>("one"), [got, setGot] = useState<Story | null>(null), [seen, setSeen] = useState(0), [busy, setBusy] = useState(false), [trouble, setTrouble] = useState("");
  const [now, setNow] = useState<{ books: Copy; about: About } | null>(null), [back, setBack] = useState(false), pressed = useRef(false);
  const meta = now?.about ?? DATED;
  const stage = useRef<HTMLDivElement>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // The books as they are now. If they don't come, or come after the button was pressed, the dated copy stays.
  useEffect(() => {
    import("../real/fresh").then(async (f) => { const books = await f.readNow(); if (alive.current && !pressed.current) setNow({ books, about: f.about(books) }); }).catch(() => {});
  }, []);
  useEffect(() => {
    if (!got || seen >= ROWS) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setSeen(ROWS);
    const t = setTimeout(() => setSeen(seen + 1), PAUSE);
    return () => clearTimeout(t);
  }, [got, seen]);
  const running = busy || (!!got && seen < ROWS);
  const press = async () => {
    if (running) return;
    pressed.current = true;
    setBusy(true); setTrouble(""); setGot(null); setSeen(0);
    stage.current?.scrollIntoView({ block: "nearest" });
    try {
      let s = await (now ? run(lie, now.books).catch(() => null) : run(lie));
      if (!alive.current) return;
      if (now && !(s && fits(s))) {
        setNow(null); setBack(true);
        s = await run(lie);
        if (!alive.current) return;
      }
      if (!s) return;
      setGot(s); setSeen(1);
      finish("copy", `On a copy of a real pool the lenders lost ${usd(lost(s, s.open))} without our lock, and ${usd(lost(s, s.lock))} with it.`);
    } catch (e) { if (alive.current) setTrouble(e instanceof Error ? e.message : String(e)); } finally { if (alive.current) setBusy(false); }
  };
  return (
    <section className="play copy" aria-labelledby="copy">
      {!alone && <h2 id="copy">Try a false price on a copy of a real pool</h2>}
      <p>This is a copy of Fixed v2.1, a lending pool on Stellar's main network, from {dateTime(meta.closed_at)} UTC{now && ", read when you opened this page"}. It runs in your browser. <strong>Nothing is sent to the pool.</strong>{back && " With today's books the story ended differently, so these are the older ones."}</p>
      <p>The false price is assumed. The pool's team had no part in this, the pool doesn't use our lock, and the lock is unaudited.</p>
      <fieldset className="lies four">
        <legend>What goes wrong?</legend>
        {ORDER.map((l) => (
          <label key={l}>
            <input type="radio" name="copy-lie" value={l} checked={l === lie} disabled={running} onChange={() => { setLie(l); setGot(null); setSeen(0); }} />
            <span><strong>{LIES[l][0]}</strong> {LIES[l][1]}</span>
          </label>
        ))}
      </fieldset>
      <div className="actions">
        <button className="primary" aria-disabled={running} onClick={() => void press()}>{running ? "Running…" : got ? "Do it again" : "Fake the price"}</button>
        <span className="muted">A few seconds, on your own computer. Nothing to install.</span>
      </div>
      <div ref={stage} role="status"><p className="said">{trouble ? `${trouble} You can try again.` : got && seen >= ROWS ? verdict(got) : running ? "The copy is running." : "The same request to both. Only the lock differs."}</p></div>
      <Result s={got} seen={seen} lie={lie} />
      <dl className="from">
        <div><dt>Copied</dt><dd>The pool's {usd(1e5 * Math.floor(meta.supplied_usd / 1e5))}, its programs, settings and books. One XLM at {usd(meta.xlm)}.</dd></div>
        <div><dt>Assumed</dt><dd>The false price, {TIMES} times too high. {int(BRINGS)} XLM as security, the loans of {usd(HONEST)} and {usd(ASKS)}, and {int(TAKES)} XLM taken out.</dd></div>
        <div><dt>Worked out in your browser</dt><dd>Every yes and no, what is lent, and what is lost.</dd></div>
      </dl>
      <details>
        <summary>What is real in this copy, and what isn't</summary>
        <dl>
          <dt>Copied from the main network</dt><dd>The programs of the pool, of its price contract and of its admin contract, all their settings, and the pool's books, from ledger {int(meta.ledger)}. One entry is changed: a made-up owner stands in for the real one.</dd>
          <dt>Ours, as on the test network</dt><dd>The files of <a href={`${FILE}docs/WORST-PRICE.md`}>the lock</a>, of its price check and of <a href="#/door/open-pools">the small contract in between</a>. They go in with the calls that the owners would have to sign.</dd>
          <dt>Played by this page</dt><dd>The two price sources, the program of the tokens, the pool's insurance fund, every person and every signature. Before the lie the price stands still. We found no bad price at the real pool in 13 months. A small program plays Stellar's network.</dd>
          <dt>Our settings</dt><dd>The lock compares with 19 earlier prices and wants 18 of them. Through it, 5% of a token's deposits may leave in an hour. The loan here is below that, so the ceiling doesn't stop it.</dd>
        </dl>
        <p>Run <a href={`${FILE}docs/REHEARSAL.md`}>842 real loans on copies like this one</a>, on Stellar's own program, from a terminal.</p>
      </details>
    </section>
  );
}

export function verdict(s: Story): string {
  const a = lost(s, s.open), b = lost(s, s.lock);
  if (s.lie === "out") return `Both let it go. The lenders are short of ${usd(a)} without the lock and ${usd(b)} with it. At this pool the lock checks new loans only.`;
  if (b) return `Our lock paid too. After ${LONG} minutes it had no true price left to compare with. Then only an hourly ceiling is left.`;
  return `Without the lock the copy lent ${usd(s.open.late.got)} for security worth ${usd(BRINGS * s.price)}. With it, nothing.`;
}

export function Result({ s, seen, lie }: { s: Story | null; seen: number; lie: Lie }) {
  const out = lie === "out", minutes = (FALSE_ROUNDS[lie] - 1) * MINUTES, asks = out ? `Take ${int(TAKES)} of the ${int(BRINGS)} XLM out` : `Ask for ${usd(ASKS)}`;
  const row = (n: number, name: string, cell: (x: Side, locked: boolean) => ReactNode, big?: boolean) => (
    <tbody className={big ? "last" : undefined}>
      <tr className="step"><th colSpan={2} scope="colgroup">{name}</th></tr>
      <tr className={big ? "got" : undefined}>{([["open", false], ["lock", true]] as const).map(([k, locked]) => <td key={k}>{s && seen >= n ? cell(s[k], locked) : <span className="muted">{s || seen ? "…" : "Not asked yet"}</span>}</td>)}</tr>
    </tbody>
  );
  const lent = (c: Came) => (c.answer.ok ? <strong>Lent {usd(c.got)}</strong> : <><strong>$0</strong> <span>{why(c)}</span></>);
  return (
    <table className="duel">
      <thead><tr><th scope="col">The pool as it is</th><th scope="col">With our lock</th></tr></thead>
      {row(1, `1. An honest loan of ${usd(HONEST)} on ${int(BRINGS)} XLM`, (x) => lent(x.honest))}
      {row(2, `2. XLM suddenly looks ${TIMES} times too dear. ${asks}`, (x) => (out ? (x.early.answer.ok ? <strong>Paid out</strong> : <><strong>Refused</strong> <span>{why(x.early)}</span></>) : lent(x.early)))}
      {row(3, `3. ${minutes} minutes later the price is still false. ${asks}`, (x, locked) => {
        const n = lost(s!, x);
        return <>
          <strong className={`amount ${n ? "bad" : "good"}`}>{usd(n)} <small>lost</small></strong>
          <span>{x.late.answer.ok ? (out ? `${int(x.late.got)} XLM left the pool. The debt of ${usd(x.honest.got)} stays, with ${usd((BRINGS - x.late.got) * s!.price)} behind it` : `Lent ${usd(x.late.got)} for security worth ${usd(BRINGS * s!.price)}`) : why(x.late)}</span>
          {locked && x.around && <span className="muted">The same request around the lock: {x.around.answer.ok ? `lent ${usd(x.around.got)}` : why(x.around).replace(/^T/, "t")}</span>}
        </>;
      }, true)}
    </table>
  );
}

/** Its own address, for whoever comes here for this alone. */
export const RealCopy = () => (
  <div className="door thief">
    <PageHead tool="copy" context="Runs in your browser"><h1 id="copy">Try a false price on a copy of a real pool</h1></PageHead>
    <TryCopy alone />
    <p className="next"><a href={`#/check/${POOL}`}>See everything about this pool on the main network</a></p>
  </div>
);
