// The ladder of attacks on the page "Try to steal": each rung names the answer of lock v3, asked live from the test network as a dry run of one call of
// the attack harness (contracts/fixtures/ladder-feed), which writes the rung's prices and then asks the lock. The slow walk-up stays a contract test.
import { type ReactNode, useEffect, useState } from "react";
import { Keypair, scValToNative, xdr } from "@stellar/stellar-sdk";
import ladderJson from "../generated/ladder.json";
import { blendRequests, dryRun, ledgerTime, Refused, simulate, stellarAsset } from "../lib/chain";
import { know } from "../lib/errors";
import { WHY } from "../lib/door";
import { duration, short, xlm } from "../lib/format";
import { ContractLink, Tx } from "../ui";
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
  live: Harness | null;
}
type Key = "one" | "both" | "held" | "ceiling" | "honest";
/** deployments/testnet-ladder.json: lock v3 in front of a pool whose two price sources are test feeds that the harness writes. `args`: the call of each rung, as XDR. */
interface Harness {
  lock: string;
  pool: string;
  harness: string;
  made_at: string;
  run: string | null;
  cap: string;
  spacing: number;
  rungs: Record<Key, { step: string; amount: string; loans: number; args: string[] }>;
}
const L = ladderJson as Ladder | null;
if (L) {
  know("lock", L.lock);
  know("pool", L.pool);
  if (L.live) {
    know("lock", L.live.lock);
    know("pool", L.live.pool);
  }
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
  by === L?.lock || by === L?.live?.lock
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

/** One rung: a dry run of one call of the harness. It writes the rung's prices into both feeds, then asks lock v3 for each loan. The borrowers' consent is recorded, not signed. */
export async function rung(h: Harness, key: Key): Promise<Named> {
  const args = h.rungs[key].args.map((a) => xdr.ScVal.fromXDR(a, "base64"));
  try {
    const sim = await dryRun(Keypair.random().publicKey(), h.harness, "attack", args, "record_allow_nonroot");
    const [outcome, , why] = (scValToNative(sim.result!.retval) as [string, string?, number?][]).at(-1)!;
    return outcome === "Refused"
      ? { name: `Refused(${WHY[why!]})`, code: why!, by: "lock v3" }
      : { name: "Done", code: null, by: "lock v3" };
  } catch (e) {
    if (e instanceof Refused) return { name: e.label.replace(/ \(error \d+\)$/, ""), code: e.code, by: whoIs(e.by) };
    throw e;
  }
}
const KEYS: Key[] = ["one", "both", "held", "ceiling", "honest"];

export interface Live {
  ms: number;
  age: number;
  attack: Named;
  honest: Named;
  rungs: Partial<Record<Key, Named>>;
}
/** Every question at once, all dry runs: no key, no fee, nothing stored. */
export async function climb(l: Ladder): Promise<Live> {
  const t = performance.now(),
    keys = l.live ? KEYS : [];
  const [now, price, attack, honest, ...rungs] = await Promise.all([
    ledgerTime(),
    simulate<{ timestamp: bigint } | null>(l.feed, "lastprice", [stellarAsset(l.collateral)]),
    ask(l, l.amount),
    ask(l, l.small),
    ...keys.map((k) => rung(l.live!, k)),
  ]);
  return {
    ms: performance.now() - t,
    age: now - Number(price.value?.timestamp ?? 0),
    attack,
    honest,
    rungs: Object.fromEntries(keys.map((k, i) => [k, rungs[i]])),
  };
}
/** `lie`: asked at a false price, so a loan that goes through is a theft. */
export const Answer = ({ a, lie }: { a: Named; lie?: boolean }) => (
  <span className="said">
    <strong className={a.name !== "Done" ? "good" : lie ? "bad" : undefined}>{a.name}</strong>
    {a.code !== null && <code>#{a.code}</code>} <span className="muted">from {a.by}</span>
  </span>
);
const Badge = ({ kind }: { kind: "live" | "recorded" | "test" }) => (
  <span className={`badge ${kind}`}>
    {{ live: "live, simulated now", recorded: "recorded", test: "contract test" }[kind]}
  </span>
);
const Recorded = ({
  s,
  also,
  children,
}: {
  s: { hash: string; at?: string };
  also?: boolean;
  children?: ReactNode;
}) => (
  <p className="where">
    {also ? <span className="muted">Recorded before as a transaction:</span> : <Badge kind="recorded" />}{" "}
    <Tx hash={s.hash} />{" "}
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

type State = Live | "asking" | Error;
/** A rung's answer: asked now when there is a harness, else as recorded. */
function Said({ live, k, recorded, lie }: { live: State; k: Key; recorded: Named; lie?: boolean }) {
  if (!L?.live) return <Answer a={recorded} lie={lie} />;
  if (live === "asking") return <span className="muted">asking…</span>;
  if (live instanceof Error) return <span className="muted">no answer</span>;
  return <Answer a={live.rungs[k]!} lie={lie} />;
}
/** Where a rung's answer comes from, and the recorded transaction of the same rung. */
function From({ live, s }: { live: State; s?: { hash: string; at?: string } }) {
  if (!L?.live) return s ? <Recorded s={s} /> : null;
  return (
    <>
      <p className="where">
        <Badge kind="live" />{" "}
        <span className="muted">
          one call of the harness <ContractLink id={L.live.harness} /> at lock v3 <ContractLink id={L.live.lock} />
          {live instanceof Object && "ms" in live && `, all rungs in ${(live.ms / 1000).toFixed(1)} s`}.
        </span>
      </p>
      {s && <Recorded s={s} also />}
    </>
  );
}

export function Ladder() {
  const [live, setLive] = useState<State>("asking");
  const go = () => {
    if (!L) return;
    setLive("asking");
    climb(L).then(setLive, (e: Error) => setLive(e));
  };
  useEffect(go, []);
  if (!L) return null;
  const { both, held, ceiling, honest, one } = L,
    H = L.live,
    loan = xlm(Number(L.amount) / 1e7),
    stale = live instanceof Object && "age" in live && live.age > Number(L.max_age),
    cap = named(ceiling.answer, ceiling.by, ceiling.ok);
  return (
    <section className="play ladder" aria-labelledby="ladder">
      <h2 id="ladder">The ladder: one attack after another at lock v3</h2>
      {H ? (
        <p>
          Each rung names the answer of lock v3 on the test network, with its number and the contract that gave it,
          asked now. A dry run can't change a price first, so each lie is one call of an attack harness: in the same
          call it writes the rung's prices into the two test price sources of a pool and then asks the pool's lock v3
          for the loans. The dry run of that call runs lock v3's real code, with no key, and stores nothing. The pool is
          Blend's own code and the lock the same file as the other lock v3 here.
        </p>
      ) : (
        <p>
          Each rung names the answer of lock v3 on the test network, with its number and the contract that gave it. A
          dry run asks the network without a key: it can only see the prices as they stand, and changing a price takes a
          transaction. So the lies are recorded transactions, and what the prices of right now allow is asked live.
        </p>
      )}
      {live instanceof Error && (
        <p role="status">
          The test network didn't answer: {live.message} <button onClick={go}>Ask again</button>
        </p>
      )}
      <ol>
        <li>
          <h3>Right now, asked live</h3>
          <p>
            The same big loan of {loan} and an honest one of {xlm(Number(L.small) / 1e7)}, as dry runs at the lock v3 of
            the recorded rungs, on the prices its test sources hold now.
          </p>
          {live === "asking" ? (
            <p className="muted now" role="status">
              Asking the test network…
            </p>
          ) : live instanceof Error ? null : (
            <>
              <p role="status">
                Big loan: <Answer a={live.attack} lie />. Honest loan: <Answer a={live.honest} />.
              </p>
              <p className="where">
                <Badge kind="live" />{" "}
                <span className="muted">
                  answered in {(live.ms / 1000).toFixed(1)} s. The test prices were written {duration(live.age)} ago
                  {stale
                    ? `, more than the ${duration(Number(L.max_age))} the lock accepts. An old price is a lie of its own, so the lock refuses every loan until somebody writes new ones.`
                    : "."}
                </span>{" "}
                <button onClick={go}>Ask again</button>
              </p>
            </>
          )}
        </li>
        {(H || one) && (
          <li data-rung="one">
            <h3>One source lies</h3>
            <p>
              {H ? (
                `${H.rungs.one.step}, and the lock is asked for ${xlm(Number(H.rungs.one.amount) / 1e7)}.`
              ) : (
                <>
                  Reflector's real test feed tells the truth, our second source says something else, and the lock is
                  asked for a loan. This copy of lock v3 has the same code, in front of a pool on Reflector's feed.
                </>
              )}
            </p>
            <p>
              <Said live={live} k="one" recorded={named(one?.answer ?? "", one?.lock ?? null, !!one?.ok)} />.{" "}
              <span className="muted">The call goes through and lends nothing.</span>
            </p>
            <From live={live} s={one ?? undefined} />
          </li>
        )}
        <li data-rung="both">
          <h3>Both sources lie</h3>
          <p>
            {H
              ? `${H.rungs.both.step}, and the lock is asked for ${xlm(Number(H.rungs.both.amount) / 1e7)}`
              : both.step}
            .
          </p>
          <p>
            <Said live={live} k="both" recorded={named(both.answer, both.by, both.ok)} />.{" "}
            <span className="muted">The call fails, nothing moves.</span>
          </p>
          <From live={live} s={both} />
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
              A walk-up is many loans, one in each round, over hours of the ledger's clock, and the ceiling counts what
              leaves in each hour by that clock. One call happens in one second of it, so this rung can't be one dry
              run.
            </span>
          </p>
        </li>
        <li className="through" data-rung="held">
          <h3>A lie that lasts {both.past?.minutes ?? ""} minutes: it gets through</h3>
          <p>
            {H ? `${H.rungs.held.step}` : held.step}.{" "}
            <Said live={live} k="held" recorded={named(held.answer, held.by, held.ok)} lie />, it lends{" "}
            {xlm(H ? Number(H.rungs.held.amount) / 1e7 : parseFloat(held.got ?? "0"))}.
          </p>
          <p>
            This is the stated limit.
            {H &&
              ` The harness dates its false rounds ${H.spacing} minutes apart, back from now. The lock reads only what the sources say, so it sees the same as a lie held that long.`}{" "}
            In the contract test the same false price comes every round: it is paid at round{" "}
            {(both.past?.rounds ?? 0) + 1}, once every price the lock looks back at is false, and only when both sources
            lie. With one honest source it is refused in every round, for three windows.{" "}
            <Test file="worst.rs" name="the_same_false_price_n_times_in_a_row" />
          </p>
          <From live={live} s={held} />
        </li>
        <li data-rung="ceiling">
          <h3>The hourly ceiling</h3>
          <p>
            {H
              ? `${H.rungs.ceiling.step}, at a ceiling of ${xlm(Number(H.cap) / 1e7)} in 60 minutes`
              : `${ceiling.step}, still at the false price: ${ceiling.expected}`}
            .
          </p>
          <p>
            <Said live={live} k="ceiling" recorded={cap} />.{" "}
            <span className="muted">The call fails, nothing moves.</span>
          </p>
          <From live={live} s={ceiling} />
        </li>
        <li className="passes" data-rung="honest">
          <h3>The honest borrow</h3>
          <p>
            {H ? H.rungs.honest.step : `${honest.step}, at true prices`}.{" "}
            <Said live={live} k="honest" recorded={named(honest.answer, honest.by, honest.ok)} />, it lends{" "}
            {xlm(H ? Number(H.rungs.honest.amount) / 1e7 : parseFloat(honest.got ?? "0"))}.
          </p>
          <From live={live} s={honest} />
        </li>
      </ol>
    </section>
  );
}
