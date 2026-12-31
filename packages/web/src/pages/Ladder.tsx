// The ladder of attacks on the page "Try to steal": each rung names the answer of lock v3, read live from the test network where a dry run can show it, recorded where it needs prices that only a transaction can write.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { scValToNative, xdr } from "@stellar/stellar-sdk";
import ladderJson from "../generated/ladder.json";
import { blendRequests, dryRun, ledgerTime, Refused, simulate, stellarAsset, submit, throwawayKey } from "../lib/chain";
import { money } from "../lib/rob";
import { know } from "../lib/errors";
import { WHY } from "../lib/door";
import { duration, short, xlm } from "../lib/format";
import { Tx } from "../ui";
import "./ladder.css";

interface Step {
  step: string;
  expected: string;
  answer: string;
  got: string | null;
  past: { rounds: number; honest: number; minutes: number } | null;
  hash: string;
  ok: boolean;
  at: string;
  by: string | null;
}
interface Ladder {
  lock: string;
  pool: string;
  feed: string;
  /** The second test feed of lock v3. */
  feed_b?: string;
  collateral: string;
  token: string;
  borrower: string;
  pledge: string;
  amount: string;
  small: string;
  max_age: string;
  both: Step;
  held: Step;
  ceiling: Step;
  honest: Step;
  one: { answer: string; hash: string; ok: boolean; lock: string; first: string } | null;
  /** The honest loan once, sent while the test feeds were older than max_age. */
  stale: { step: string; answer: string; hash: string; ok: boolean; at: string } | null;
}
const L = ladderJson as Ladder | null;
if (L) {
  know("lock", L.lock);
  know("pool", L.pool);
}
const TESTS = "https://github.com/Dakshhhhh-ops/firebreak/blob/main/contracts/firebreak-door/src/test/";

/** One answer, named as its contract names it, with its number and the contract that gave it. */
export interface Named {
  name: string;
  code: number | null;
  by: string;
}
/** A recorded answer as testnet-lock-v3.json writes it: `Done`, `Refused: <Why>` or `contract #<n>`. */
export function named(answer: string, by: string | null, ok: boolean): Named {
  const who = whoIs(by);
  if (answer.startsWith("Refused: ")) {
    const why = answer.slice(9);
    return { name: `Refused(${why})`, code: WHY.indexOf(why), by: who };
  }
  const code = Number(/^contract #(\d+)$/.exec(answer)?.[1]);
  if (code) return { name: new Refused(code, by).label.replace(/ \(error \d+\)$/, ""), code, by: who };
  return { name: ok ? "Done" : answer, code: null, by: who };
}
const whoIs = (by: string | null) =>
  by === L?.lock
    ? "lock v3"
    : by === L?.one?.lock
      ? "a second copy of lock v3"
      : by === L?.pool
        ? "Blend's pool"
        : by
          ? short(by)
          : "a contract the record doesn't name";

/** What the dry run of one `submit` at lock v3 answered. */
async function ask(l: Ladder, amount: string): Promise<Named> {
  const args = blendRequests(l.borrower, [
    { address: l.collateral, amount: BigInt(l.pledge), request_type: 2 },
    { address: l.token, amount: BigInt(amount), request_type: 4 },
  ]);
  try {
    const sim = await dryRun(l.borrower, l.lock, "submit", args);
    const [outcome, , why] = scValToNative(sim.result!.retval) as [string, string?, number?];
    return outcome === "Refused"
      ? { name: `Refused(${WHY[why!]})`, code: why!, by: "lock v3" }
      : { name: "Done", code: null, by: "lock v3" };
  } catch (e) {
    if (e instanceof Refused) return { name: e.label.replace(/ \(error \d+\)$/, ""), code: e.code, by: whoIs(e.by) };
    throw e;
  }
}

export interface Live {
  ms: number;
  age: number;
  /** When the newest test price was written, in seconds, read from the feed. */
  written: number;
  attack: Named;
  honest: Named;
  /** True: this browser wrote the test prices just before asking. A string: why it could not. */
  wrote?: true | string;
  /** The answer on the old prices, before this browser wrote new ones. */
  before?: Live;
}
/** Stands in for an answer that has not come yet. */
const ASKING: Named = { name: "", code: null, by: "" };
/** Whole minutes since the newest test price was written. */
export const minutesOld = (l: Pick<Live, "age">) => Math.floor(l.age / 60);
/** The prices' age alone, known before the two loans are answered. */
export type Early = Pick<Live, "age" | "written">;
/** Three questions at once, all dry runs: no key, no fee, nothing stored. `early` gets the prices' age as soon as the feed is read. */
export async function climb(l: Ladder, early?: (e: Early) => void): Promise<Live> {
  const t = performance.now();
  const read = Promise.all([
    ledgerTime(),
    simulate<{ timestamp: bigint } | null>(l.feed, "lastprice", [stellarAsset(l.collateral)]),
  ]).then(([now, price]) => {
    const written = Number(price.value?.timestamp ?? 0);
    return { age: now - written, written };
  });
  read.then(early, () => {});
  const [age, attack, honest] = await Promise.all([read, ask(l, l.amount), ask(l, l.small)]);
  return { ms: performance.now() - t, ...age, attack, honest };
}
/** Seconds. A price this young was just written, maybe as another visitor's lie in the middle of their run: it is left alone. */
const YOUNG = 60;
let writes = 0;
/** Writes a new round of the fixed test price into both feeds with their public stage(false), from a wallet made in this tab and funded by the faucet. Not the mainnet price. */
export async function restage(l: Ladder): Promise<true | string> {
  try {
    const [now, price] = await Promise.all([
      ledgerTime(),
      simulate<{ timestamp: bigint } | null>(l.feed, "lastprice", [stellarAsset(l.collateral)]),
    ]);
    if (now - Number(price.value?.timestamp ?? 0) < YOUNG)
      return "the test prices had been written less than a minute ago";
    const key = await throwawayKey(`fresh ${++writes}`);
    await money(key);
    // One key sends one transaction at a time, so the two feeds go one after the other.
    for (const feed of [l.feed, l.feed_b ?? l.feed]) {
      const r = await submit(key, feed, "stage", [xdr.ScVal.scvBool(false)], () => {});
      if (!r.ok) return "the transaction that writes the test price failed";
    }
    return true;
  } catch (e) {
    return (e as Error)?.message ?? String(e);
  }
}

/** `lie`: asked at a false price, so a loan that goes through is a theft. */
export const Answer = ({ a, lie }: { a: Named; lie?: boolean }) => (
  <span className="said">
    <strong className={a.name !== "Done" ? "good" : lie ? "bad" : undefined}>{a.name}</strong>
    {a.code !== null && <code>#{a.code}</code>} <span className="muted">from {a.by}</span>
  </span>
);
const Badge = ({ kind }: { kind: "live" | "recorded" | "test" }) => (
  <span className={`badge ${kind}`}>{{ live: "live", recorded: "recorded", test: "contract test" }[kind]}</span>
);
const Recorded = ({ s, children }: { s: { hash: string; at?: string }; children?: ReactNode }) => (
  <p className="where">
    <Badge kind="recorded" /> <Tx hash={s.hash} />{" "}
    <a href={`https://stellar.expert/explorer/testnet/tx/${s.hash}`} target="_blank" rel="noreferrer">
      See it on Stellar
    </a>
    {s.at && <span className="muted"> {s.at.slice(0, 16).replace("T", ", ")} UTC</span>}
    {children}
  </p>
);
const Test = ({ file, name }: { file: string; name: string }) => (
  <a href={`${TESTS}${file}`} target="_blank" rel="noreferrer">
    <code>{name}</code>
  </a>
);

/** The live answer: on old prices it leads with why every loan is refused, and with the button that writes fresh ones. */
export function Now({ live, max, again }: { live: Live | Early; max: number; again: () => void }) {
  const stale = live.age > max;
  // The two loans are still being asked: only the age is known, and it is shown only when it is too old.
  if (!("attack" in live))
    return stale ? <Now live={{ ...live, ms: 0, attack: ASKING, honest: ASKING }} max={max} again={again} /> : null;
  const asking = live.attack === ASKING;
  return (
    <>
      {stale ? (
        <>
          <p role="status">
            The test prices are {minutesOld(live)} min old, so lock v3 would refuse every loan as CannotJudge (shown
            below). Press to write a fresh test price and ask again.{" "}
            <button className="lead" onClick={again}>
              Ask again
            </button>
          </p>
          {asking ? (
            <p className="muted small now">Asking lock v3 for both loans…</p>
          ) : (
            <p className="muted small">
              Big loan: <Answer a={live.attack} lie />. Honest loan: <Answer a={live.honest} />.
            </p>
          )}
        </>
      ) : (
        <p role="status">
          Big loan: <Answer a={live.attack} lie />. Honest loan: <Answer a={live.honest} />.
        </p>
      )}
      {live.before && !stale && (
        <p className="muted small">
          Before, on test prices {minutesOld(live.before)} min old: big loan <Answer a={live.before.attack} lie />,
          honest loan <Answer a={live.before.honest} />.
        </p>
      )}
      <p className="where" hidden={asking}>
        <Badge kind="live" />{" "}
        {live.wrote === true && (
          <>
            <strong>A fresh fixed test price, written just now by your browser, then asked.</strong>{" "}
          </>
        )}
        <span className="muted">
          answered in {(live.ms / 1000).toFixed(1)} s. The test prices were written{" "}
          {new Date(live.written * 1000).toLocaleString()}, {duration(live.age)} ago, read from the feed
          {stale
            ? `, more than the ${duration(max)} the lock accepts. An old price is a lie of its own, so the lock refuses every loan until somebody writes new ones.`
            : "."}
          {typeof live.wrote === "string" && ` Your browser could not write a fresh test price: ${live.wrote}.`}
        </span>
        {!stale && (
          <>
            {" "}
            <button onClick={again}>Ask again</button>
          </>
        )}
      </p>
    </>
  );
}

export function Ladder() {
  const [live, setLive] = useState<Live | Early | "asking" | "writing" | Error>("asking");
  /** The newest question: an older one that answers late is dropped. */
  const turn = useRef(0);
  const go = () => {
    if (!L) return;
    setLive("asking");
    const n = ++turn.current,
      mine = (v: Live | Early | Error) => n === turn.current && setLive(v);
    // Old prices are told at once; fresh ones wait for the answers, as before.
    climb(L, (e) => e.age > Number(L.max_age) && mine(e)).then(mine, mine);
  };
  useEffect(go, []);
  /** "Ask again": writes fresh test prices first, then asks. A failed write still asks, and says why. */
  const again = () => {
    if (!L) return;
    const was = live instanceof Object && "attack" in live && live.age > Number(L.max_age) ? live : undefined;
    // A press while the first answers are still coming wins over them.
    const n = ++turn.current,
      mine = (v: Live | Error) => n === turn.current && setLive(v);
    setLive("writing");
    restage(L)
      .then(async (wrote) => ({ ...(await climb(L)), wrote, before: was?.before ?? was }))
      .then(mine, mine);
  };
  if (!L) return null;
  const { both, held, ceiling, honest, one, stale: old } = L,
    loan = xlm(Number(L.amount) / 1e7),
    cap = named(ceiling.answer, ceiling.by, ceiling.ok);
  return (
    <section className="play ladder" aria-labelledby="ladder">
      <h2 id="ladder">The ladder: one attack after another at lock v3</h2>
      <p>
        Each rung names the answer of lock v3 on the test network, with its number and the contract that gave it. A dry
        run asks the network without a key: it can only see the prices as they stand, and changing a price takes a
        transaction. So the lies are recorded transactions, and what the prices of right now allow is asked live.
      </p>
      <ol>
        <li>
          <h3>Right now, asked live</h3>
          <p>
            The same big loan of {loan} and an honest one of {xlm(Number(L.small) / 1e7)}, as dry runs at lock v3.
          </p>
          {live === "asking" || live === "writing" ? (
            <p className="muted now" role="status">
              {live === "writing"
                ? "Writing a fresh fixed test price from a new test wallet in your browser, then asking…"
                : "Asking the test network…"}
            </p>
          ) : live instanceof Error ? (
            <p role="status">
              The test network didn't answer: {live.message} <button onClick={again}>Ask again</button>
            </p>
          ) : (
            <>
              <Now live={live} max={Number(L.max_age)} again={again} />
              <p className="muted">
                "Ask again" first writes a fresh round at the fixed test price (not the mainnet price) from a throwaway
                test wallet that Stellar's faucet funds in your browser. A job does the same every time one of eight
                frequent jobs on main finishes, and on a 5-minute schedule, though GitHub can still leave gaps:{" "}
                <a href="https://github.com/Dakshhhhh-ops/firebreak/actions/workflows/evidence-keep-v3-fresh.yml">
                  keep-v3-fresh
                </a>
                . If the job stops, the prices grow old and the answer above turns into a refusal.
              </p>
            </>
          )}
        </li>
        {old && (
          <li>
            <h3>The prices are too old</h3>
            <p>{old.step}.</p>
            <p>
              <Answer a={named(old.answer, L.lock, old.ok)} />.{" "}
              <span className="muted">The transaction succeeded and lent nothing: an old price is not judged.</span>
            </p>
            <Recorded s={old} />
          </li>
        )}
        {one && (
          <li>
            <h3>One source lies</h3>
            <p>
              Reflector's real test feed tells the truth, our second source says something else, and the lock is asked
              for a loan. This copy of lock v3 has the same code, in front of a pool on Reflector's feed.
            </p>
            <p>
              <Answer a={named(one.answer, one.lock, one.ok)} />.{" "}
              <span className="muted">The transaction succeeded and lent nothing.</span>
            </p>
            <Recorded s={one} />
          </li>
        )}
        <li>
          <h3>Both sources lie</h3>
          <p>{both.step}.</p>
          <p>
            <Answer a={named(both.answer, both.by, both.ok)} />.{" "}
            <span className="muted">The transaction failed, nothing moved.</span>
          </p>
          <Recorded s={both} />
        </li>
        <li>
          <h3>A slow walk-up</h3>
          <p>
            Both sources climb a little every round, too little for any rule on prices. The attacker borrows all it can
            in each round. The hourly ceiling stops it: past it, <Answer a={cap} />.
          </p>
          <p className="where">
            <Badge kind="test" />{" "}
            <Test file="ceiling.rs" name="a_slow_climb_that_fools_both_sources_meets_the_ceiling" />{" "}
            <span className="muted">
              A walk-up takes hours of real prices, which a dry run can't make and our test sources can't write.
            </span>
          </p>
        </li>
        <li className="through">
          <h3>A lie that lasts {both.past?.minutes ?? ""} minutes: it gets through</h3>
          <p>
            {held.step}. <Answer a={named(held.answer, held.by, held.ok)} lie />, it paid{" "}
            {xlm(parseFloat(held.got ?? "0"))}.
          </p>
          <p>
            This is the stated limit. In the contract test the same false price comes every round: it is paid at round{" "}
            {(both.past?.rounds ?? 0) + 1}, once every price the lock looks back at is false, and only when both sources
            lie. With one honest source it is refused in every round, for three windows.{" "}
            <Test file="worst.rs" name="the_same_false_price_n_times_in_a_row" />
          </p>
          <Recorded s={held} />
        </li>
        <li>
          <h3>The hourly ceiling</h3>
          <p>
            {ceiling.step}, still at the false price: {ceiling.expected}.
          </p>
          <p>
            <Answer a={cap} />. <span className="muted">The transaction failed, nothing moved.</span>
          </p>
          <Recorded s={ceiling} />
        </li>
        <li className="passes">
          <h3>The honest borrow</h3>
          <p>
            {honest.step}, at true prices. <Answer a={named(honest.answer, honest.by, honest.ok)} />, lent{" "}
            {xlm(parseFloat(honest.got ?? "0"))}.
          </p>
          <Recorded s={honest} />
        </li>
      </ol>
    </section>
  );
}
