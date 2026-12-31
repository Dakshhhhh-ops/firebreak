// What people have taken out of the two test pools with the page "Try to steal". Read from Stellar's test network by this browser.
import { useEffect, useRef, useState } from "react";
import { liveTransport } from "../../../census/src/transport";
import {
  advance,
  type Attempt,
  type Count,
  type Pairs,
  type Side,
  type State,
  wall,
  type Wall,
} from "../../../census/src/wall";
import alwaysJson from "../generated/always.json";
import visitorsJson from "../generated/visitors.json";
import { asPair } from "../lib/door";
import { count, dateTime } from "../lib/format";
import { REPO } from "../lib/numbers";
import { Big, Table } from "../ui";
import { yours } from "../lib/rob";
import { dollars, inDollars, LIES } from "./Rob";

const pair = asPair(visitorsJson),
  PAIRS = { visitors: visitorsJson, always: alwaysJson } as unknown as Pairs;
/** A job writes down what it has read so far. The browser reads on from there. */
const SO_FAR = "https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/wall-of-thieves/logs/wall.json";
/** Milliseconds. An attempt that was under way when the list was written is over by then. Only keys that bought their collateral after that are asked for, because the server is a public one. The job looks further back. */
const UNDER_WAY = 300_000;
/** Milliseconds until a new attempt has reached the server that lists transactions. */
const LANDED = 6000;
/** All of them, so that one of a visitor isn't hidden behind many of ours. The page shows a few. */
const MANY = 10_000,
  SHOWN = 5;

let state: State | null = null;
async function news(show: (s: State) => void) {
  if (!state) {
    const r = await fetch(SO_FAR, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`The list so far: ${r.status}`);
    state = (await r.json()) as State;
    show(state);
  }
  state = await advance(liveTransport({}, 3), PAIRS, state, {
    hours: (Date.now() - Date.parse(state.made_at) + UNDER_WAY) / 3_600_000,
  });
  show(state);
}

/** The list so far, read once, for the counter at the top of the page. The wall below reads on from it. */
export function useWall() {
  const [w, setW] = useState<Wall | null>(() => state && wall(state, MANY));
  useEffect(() => {
    if (state) return;
    let gone = false;
    fetch(SO_FAR, { signal: AbortSignal.timeout(8000) })
      .then((r) => (r.ok ? (r.json() as Promise<State>) : Promise.reject()))
      .then(
        (s) => {
          state ??= s;
          if (!gone) setW(wall(state, MANY));
        },
        () => {},
      );
    return () => {
      gone = true;
    };
  }, []);
  return w;
}

/** Attacks with a sudden lie that reached the pool with our lock, each one a transaction. The lie that has lasted all along is left out: it beats the lock, and the page says so. */
export const sudden = (w: Wall) => w.newest.filter((a) => a.locked && (a.lie === "one" || a.lie === "all"));

/** `tries`: how many attempts the visitor has finished. After each one the list is read again. Nothing is read before the wall comes into view. */
export function WallOfThieves({ tries, again }: { tries: number; again: () => void }) {
  const [w, setW] = useState<Wall | null>(() => state && wall(state, MANY)),
    [failed, setFailed] = useState(false),
    [seen, setSeen] = useState(false),
    at = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!at.current) return;
    const o = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        setSeen(true);
        o.disconnect();
      }
    });
    o.observe(at.current);
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    if (!seen) return;
    let gone = false;
    const read = () =>
      news((s) => {
        if (!gone) setW(wall(s, MANY));
      }).then(
        () => {
          if (!gone) setFailed(false);
        },
        () => {
          if (!gone) setFailed(true);
        },
      );
    const t = setTimeout(read, tries ? LANDED : 0);
    return () => {
      gone = true;
      clearTimeout(t);
    };
  }, [tries, seen]);
  if (!pair || !PAIRS.always) return null;
  return (
    <section ref={at} className="score wall" aria-labelledby="wall">
      <h2 id="wall">Wall of thieves</h2>
      {w ? (
        <Thieves w={w} again={again} you={yours()} />
      ) : (
        <p className="muted">
          {failed ? "The list can't be read right now. Your own attempt still works." : "Reading the attempts so far…"}
        </p>
      )}
      {w && failed && <p className="muted">Newer attempts can't be read right now.</p>}
    </section>
  );
}

const money = (xlm: number) => dollars(inDollars(pair!, xlm));
/** What our lock did in the complete attempts. */
const inWords = (c: Count) =>
  [c.refused && `${c.refused} refused`, c.paid && `${c.paid} paid`, c.failed && `${c.failed} failed for another reason`]
    .filter(Boolean)
    .join(", ");

/** What these attempts took from one pool. */
const took = (of: Attempt[], pool: "open" | "locked") => of.reduce((sum, a) => sum + (a[pool]?.taken ?? 0), 0);
/** The sums above cover the complete attempts, so that they fit the count. The rest is said here, never left out. */
const notCounted = (rest: Attempt[], emptied = "") => {
  const paid = rest.filter((a) => a.locked?.result === "paid").length;
  return rest.length
    ? ` Not counted above: ${count(rest.length, "attempt")} that stopped halfway. ${rest.length === 1 ? "It" : "They"} took ${money(took(rest, "open"))} from the pool without a lock${emptied}. Our lock ${paid ? `paid in ${paid} of them, ${money(took(rest, "locked"))}` : "paid nothing"}.`
    : "";
};

/** `you`: this tab's throwaway keys. Their attempts come first and are marked "you". */
export function Thieves({
  w: { visitors: v, us, newest, made_at },
  again,
  you = [],
}: {
  w: Wall;
  again: () => void;
  you?: string[];
}) {
  const came = v.attempts + v.incomplete > 0,
    href = `${REPO}/tree/wall-of-thieves`,
    theirs = newest.filter((a) => !a.by_us),
    mine = newest.filter((a) => a.by_us),
    // The list keeps only the first and last four letters of a key.
    short = you.map((k) => `${k.slice(0, 4)}…${k.slice(-4)}`),
    isYou = (a: Attempt) => [a.open?.who, a.locked?.who].some((k) => !!k && short.includes(k)),
    rows = [...newest.filter(isYou), ...(came ? theirs : mine).filter((a) => !isYou(a))].slice(0, SHOWN);
  const full = theirs.filter((a) => a.complete),
    ours = mine.filter((a) => a.complete),
    locked = took(full, "locked");
  return (
    <>
      {came ? (
        <Big
          facts={[
            {
              n: String(v.attempts),
              words: `${v.attempts === 1 ? "attempt" : "attempts"} by visitors`,
              beside: `At the pool with our lock: ${inWords(v) || "none finished"}.`,
              href,
            },
            { n: money(took(full, "open")), words: "taken from the pool without a lock", tone: "bad", href },
            {
              n: money(locked),
              words: "taken from the pool with our lock",
              tone: took(theirs, "locked") ? "bad" : "good",
              href,
            },
          ]}
        />
      ) : (
        <div className="invite">
          <p>
            <strong>No visitor has tried yet. Be the first.</strong>
          </p>
          <button onClick={again}>Choose a lie</button>
        </div>
      )}
      {v.incomplete > 0 && <p>{notCounted(theirs.filter((a) => !a.complete))}</p>}
      <h3>{came ? "Newest attempts" : "Until then, our own test runs"}</h3>
      <Table stack label={came ? "Newest attempts by visitors" : "Newest attempts by us"}>
        <thead>
          <tr>
            <th>When, in UTC</th>
            <th>The lie</th>
            <th>Pool without a lock</th>
            <th>Pool with our lock</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <Row key={(a.open ?? a.locked)!.tx} a={a} you={isYou(a)} />
          ))}
        </tbody>
      </Table>
      <p className="muted">
        Our own test runs are counted apart. {count(us.attempts, "attempt")} took {money(took(ours, "open"))} from the
        pool without a lock and {money(took(ours, "locked"))} from ours
        {us.attempts > 0 && ` (at our lock: ${inWords(us)})`}.
        {notCounted(
          mine.filter((a) => !a.complete),
          ", which one test emptied with large loans",
        )}{" "}
        Read from Stellar's test network on {dateTime(Date.parse(made_at) / 1000)} UTC.{" "}
        <a href={href}>The whole list</a>
      </p>
    </>
  );
}

const Row = ({ a, you }: { a: Attempt; you: boolean }) => (
  <tr className={you ? "you" : undefined}>
    <td className="lead">
      {dateTime(Date.parse(a.at) / 1000)}
      {you && <strong> (you)</strong>}
    </td>
    <td data-l="The lie">{a.lie ? LIES[a.lie][0] : "Not known"}</td>
    <td data-l="Without a lock">
      <Ending side={a.open} pool="without a lock" />
    </td>
    <td data-l="With our lock">
      <Ending side={a.locked} pool="with our lock" />
    </td>
  </tr>
);
function Ending({ side: s, pool }: { side: Side | null; pool: string }) {
  if (!s) return <>Not asked</>;
  const words =
    s.result === "paid" ? `${money(s.taken)} stolen` : s.result === "refused" ? "Refused" : "Failed for another reason";
  return (
    <a
      className={s.result === "paid" ? "bad" : s.result === "refused" ? "good" : undefined}
      href={`https://stellar.expert/explorer/testnet/tx/${s.tx}`}
      target="_blank"
      rel="noreferrer"
      aria-label={`${words}, the pool ${pool}, on Stellar`}
    >
      {words}
    </a>
  );
}
