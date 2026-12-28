// What people have taken out of the two test pools with the page "Try to steal". Read from Stellar's test network by this browser.
import { useEffect, useState } from "react";
import { liveTransport } from "../../../census/src/transport";
import { advance, type Attempt, type Count, type Pairs, type Side, type State, wall, type Wall } from "../../../census/src/wall";
import alwaysJson from "../generated/always.json";
import visitorsJson from "../generated/visitors.json";
import { asPair } from "../lib/door";
import { count, dateTime } from "../lib/format";
import { REPO } from "../lib/numbers";
import { Big, Table } from "../ui";
import { dollars, inDollars, LIES } from "./Rob";

const pair = asPair(visitorsJson), PAIRS = { visitors: visitorsJson, always: alwaysJson } as unknown as Pairs;
/** A job writes down what it has read so far. The browser reads on from there. */
const SO_FAR = "https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/wall-of-thieves/logs/wall.json";
/** Hours. Keys that bought their collateral longer ago are not asked for again. */
const YOUNG = 2;
/** Milliseconds until a new attempt has reached the server that lists transactions. */
const LANDED = 6000;
/** All of them, so that one of a visitor isn't hidden behind many of ours. The page shows a few. */
const MANY = 10_000, SHOWN = 5;

let state: State | null = null;
async function news(show: (s: State) => void) {
  if (!state) {
    const r = await fetch(SO_FAR, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`The list so far: ${r.status}`);
    state = (await r.json()) as State;
    show(state);
  }
  state = await advance(liveTransport({}, 3), PAIRS, state, { hours: YOUNG });
  show(state);
}

/** `tries`: how many attempts the visitor has finished. After each one the list is read again. */
export function WallOfThieves({ tries, again }: { tries: number; again: () => void }) {
  const [w, setW] = useState<Wall | null>(() => state && wall(state, MANY)), [failed, setFailed] = useState(false);
  useEffect(() => {
    let gone = false;
    const read = () => news((s) => { if (!gone) setW(wall(s, MANY)); }).then(() => { if (!gone) setFailed(false); }, () => { if (!gone) setFailed(true); });
    const t = setTimeout(read, tries ? LANDED : 0);
    return () => { gone = true; clearTimeout(t); };
  }, [tries]);
  if (!pair || !PAIRS.always) return null;
  return (
    <section className="score wall" aria-labelledby="wall">
      <h2 id="wall">Wall of thieves</h2>
      {w ? <Thieves w={w} again={again} /> : <p className="muted">{failed ? "The list can't be read right now. Your own attempt still works." : "Reading the attempts so far…"}</p>}
      {w && failed && <p className="muted">Newer attempts can't be read right now.</p>}
    </section>
  );
}

const money = (xlm: number) => dollars(inDollars(pair!, xlm));
/** What our lock did in the complete attempts. */
const inWords = (c: Count) => [c.refused && `${c.refused} refused`, c.paid && `${c.paid} paid`, c.failed && `${c.failed} failed for another reason`].filter(Boolean).join(", ");

export function Thieves({ w: { visitors: v, us, newest, made_at }, again }: { w: Wall; again: () => void }) {
  const came = v.attempts + v.incomplete > 0, href = `${REPO}/tree/wall-of-thieves`, rows = newest.filter((a) => a.by_us !== came).slice(0, SHOWN);
  return (
    <>
      {came ? <Big facts={[
        { n: String(v.attempts), words: `${v.attempts === 1 ? "attempt" : "attempts"} by visitors`, beside: `At the pool with our lock: ${inWords(v) || "none finished"}.${v.incomplete ? ` Another ${v.incomplete} stopped halfway.` : ""}`, href },
        { n: money(v.taken_open), words: "taken from the pool without a lock", tone: "bad", href },
        { n: money(v.taken_locked), words: "taken from the pool with our lock", tone: v.taken_locked ? "bad" : "good", href },
      ]} /> : <div className="invite"><p><strong>No visitor has tried yet. Be the first.</strong></p><button onClick={again}>Choose a lie</button></div>}
      <h3>{came ? "Newest attempts" : "Until then, our own test runs"}</h3>
      <Table stack label={came ? "Newest attempts by visitors" : "Newest attempts by us"}>
        <thead><tr><th>When, in UTC</th><th>The lie</th><th>Pool without a lock</th><th>Pool with our lock</th></tr></thead>
        <tbody>{rows.map((a) => <Row key={(a.open ?? a.locked)!.tx} a={a} />)}</tbody>
      </Table>
      <p className="muted">Our own test runs are counted apart: {count(us.attempts, "attempt")}{us.attempts > 0 && ` (at our lock: ${inWords(us)})`} and {us.incomplete} that stopped halfway. They took {money(us.taken_open)} from the pool without a lock, which one test emptied, and {money(us.taken_locked)} from ours. Read from Stellar's test network on {dateTime(Date.parse(made_at) / 1000)} UTC. <a href={href}>The whole list</a></p>
    </>
  );
}

const Row = ({ a }: { a: Attempt }) => (
  <tr>
    <td className="lead">{dateTime(Date.parse(a.at) / 1000)}</td>
    <td data-l="The lie">{a.lie ? LIES[a.lie][0] : "Not known"}</td>
    <td data-l="Without a lock"><Ending side={a.open} pool="without a lock" /></td>
    <td data-l="With our lock"><Ending side={a.locked} pool="with our lock" /></td>
  </tr>
);
function Ending({ side: s, pool }: { side: Side | null; pool: string }) {
  if (!s) return <>Not asked</>;
  const words = s.result === "paid" ? `${money(s.taken)} stolen` : s.result === "refused" ? "Refused" : "Failed for another reason";
  return <a className={s.result === "paid" ? "bad" : s.result === "refused" ? "good" : undefined} href={`https://stellar.expert/explorer/testnet/tx/${s.tx}`} target="_blank" rel="noreferrer" aria-label={`${words}, the pool ${pool}, on Stellar`}>{words}</a>;
}
