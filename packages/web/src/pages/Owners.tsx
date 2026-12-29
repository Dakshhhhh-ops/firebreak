// The page "Use it": test the pool you plan, check an open one, protect it, and the price check alone. The amounts are those of the tables in docs/WHY-NOT-A-FEED.md.
import { useState } from "react";
import choiceJson from "../generated/choice.json";
import planJson from "../generated/plan.json";
import readersJson from "../generated/readers.json";
import { date, usd, usdShort } from "../lib/format";
import { LENDER } from "../lib/holders";
import { REPO } from "../lib/numbers";
import type { Kind } from "../lib/plan";
import { Section } from "../ui";

/** `left`: what left the pool at a false price. `lent`: the part that was a loan. `safe`: that loan had enough collateral, so nobody lost it. */
interface Loss {
  left: number;
  lent: number;
  safe: boolean;
}
type Way = "plain" | "three" | "lock";
type Lie = "one" | "two";
const choice = choiceJson as Record<Lie, Record<Way, Loss>> | null,
  action = planJson?.action;
const readers = readersJson as { to: string; all: number; used: number; one_company: number; no_pool: number } | null;
const DOCS = `${REPO}/blob/main/docs/`;
const WAYS: [Way, string][] = [
  ["plain", "One price source"],
  ["three", "Three sources"],
  ["lock", "Our lock"],
];
/** Invented plans of the planner, one for each way to read a price (Owners.test.tsx compares them). */
export const SAMPLES: [Kind, string][] = [
  ["one", "One source"],
  ["jump", "One source, jump limit"],
  ["three", "Three sources"],
  ["lock", "One source, our lock"],
];
const LIES: [Lie, string][] = [
  ["one", "One source, for 10 minutes"],
  ["two", "Two at once, for 2 hours"],
];
const SAYS: Record<Lie, Record<Way, string>> = {
  one: {
    plain: "One false price is enough. Read three sources instead. You don't need our lock for that.",
    three:
      "The two others outvote the liar. This is cheaper than our lock, no app has to change, and you don't need the lock for it.",
    lock: "It refuses every loan at the false price, honest ones too. A false price can still start a liquidation. Three sources do better here.",
  },
  two: {
    plain: "Nothing limits the loss.",
    three: "Two liars outvote the honest one. Nothing limits the loss.",
    lock: "It doesn't stop this lie. Its limit per hour keeps the loss smaller. If you fear two wrong sources at once, take the lock, best with three sources.",
  },
};
const money = (n: number) => (n >= 1e6 ? usdShort(n) : usd(Math.round(n / 100) * 100));

export function Choose({ way: w = "three", lie: l = "two" }: { way?: Way; lie?: Lie }) {
  const [way, setWay] = useState(w),
    [lie, setLie] = useState(l);
  if (!choice) return null;
  const { left, lent, safe } = choice[lie][way],
    lost = safe ? 0 : left;
  return (
    <section className="path choose" aria-labelledby="choose">
      <h2 id="choose">What reads your pool's price, and who lies?</h2>
      <div className="sends" role="radiogroup" aria-label="What reads the pool's price">
        {WAYS.map(([k, name]) => (
          <label key={k}>
            <input type="radio" name="way" checked={k === way} onChange={() => setWay(k)} />
            <span>{name}</span>
          </label>
        ))}
      </div>
      <div className="sends" role="radiogroup" aria-label="Who lies, and how long">
        {LIES.map(([k, name]) => (
          <label key={k}>
            <input type="radio" name="lie" checked={k === lie} onChange={() => setLie(k)} />
            <span>{name}</span>
          </label>
        ))}
      </div>
      <div className={`track${lost ? " bad" : ""}`}>
        <div className="end" role="status">
          <p>Lost in our simulation</p>
          <strong>{money(lost)}</strong>
          <p>
            {SAYS[lie][way]}
            {safe && ` ${money(left)} was lent, on enough collateral.`}
            {!safe && !lent && " No loan was paid."}
          </p>
        </div>
      </div>
      <p className="fine">
        Our own simulation on Blend's pool code, with made-up people. The lock in it is our earlier lock, which has no
        check of the last 20 prices. <a href={`${DOCS}WHY-NOT-A-FEED.md`}>Every case, also where the lock is worse</a>
      </p>
    </section>
  );
}

export function Owners() {
  return (
    <>
      <header className="tool-head use-head">
        <div className="tool-copy">
          <p className="kicker">Use it</p>
          <h1>Opening a lending pool? Test your plan first</h1>
          <p className="lede">
            For the team about to open a lending pool on Blend's code. The whole lock fits there. It isn't audited, so
            start with your plan: a Blend pool can never change its price source, so the time is before you open it.
          </p>
          <p className="actions">
            <a className="button" href="#/plan">
              Test your plan
            </a>
          </p>
          <p className="fine">
            <b>Free: no wallet, no sign-up, no real money.</b> The code is open. The test is useful without our lock. 0
            outside users, and nobody has asked for the lock.
          </p>
          <p className="fine">
            Also usable alone: <a href="#/price">the price check</a>, for any app that pays out by a price.
          </p>
          <p className="fine">
            Already open? <a href="#/dry-run">The install calls at the two pools that lend today, asked of mainnet</a>.
            Nothing signed or sent.
          </p>
        </div>
        <Choose />
      </header>
      <Section id="test-first" title="1. Test a pool before you open it" note={<p>Needs nobody's permission.</p>}>
        <dl className="rows">
          <div>
            <dt>
              <a href="#/plan">In your browser</a>
            </dt>
            <dd>Seconds. Pick the settings, and see what each lie takes. Simulated, on real prices.</dd>
          </div>
          <div>
            <dt>
              <a href={`${DOCS}TEST-YOUR-POOL.md`}>On the test network</a>
            </dt>
            <dd>
              8 to 11 minutes, one command. It opens a copy of your pool, stops its price, ages it, lets it fall and
              lie, and writes a report with every transaction.
            </dd>
          </div>
          {action && (
            <div>
              <dt>
                <a href={`${DOCS}TEST-YOUR-POOL.md#check-it-on-every-pull-request`}>On every pull request</a>
              </dt>
              <dd>
                Three lines on GitHub. The check turns red when your settings would let a thief drain the pool because
                one source lies. Simulated. Nobody outside our project uses it yet.
              </dd>
            </div>
          )}
        </dl>
        <nav className="picks" aria-label="Invented plans">
          <span>Or look at a plan that we invented. The answers differ:</span>
          {SAMPLES.map(([kind, name]) => (
            <a key={kind} href={`#/plan/${kind}`}>
              {name}
            </a>
          ))}
        </nav>
      </Section>
    </>
  );
}

const API = "https://firebreak-stellar.vercel.app/api/";
/** Below the form that checks an open pool. */
export const Protect = () => (
  <>
    <Section id="protect" title="3. Protect a pool with the lock">
      <dl className="rows">
        <div>
          <dt>Two sources lie at once</dt>
          <dd>
            <strong>
              <a href="#/door">Our lock</a> limits what leaves per hour.
            </strong>{" "}
            It fits pools on Blend's or BLNT's code only. It needs the pool's admin role and a change in every app, and
            it turns away some honest loans.
          </dd>
        </div>
        <div>
          <dt>One source lies</dt>
          <dd>
            <strong>Use a feed that reads three as well.</strong> It stops a single lie more cheaply than our lock, and
            no app has to change.
          </dd>
        </div>
      </dl>
      <p>
        A false price that lasts gets past the lock too. The lock runs on the test network only. Nobody outside has
        audited it, no pool uses it, and no real money has gone through it. On the main network it would{" "}
        <a href={`${DOCS}NEW-POOL.md#what-it-costs`}>cost a pool something</a>.
      </p>
    </Section>
    <Section
      id="price"
      title="Also usable alone: the price check"
      note={<p>For any contract that pays out by a price, not only pools.</p>}
    >
      <dl className="rows">
        <div>
          <dt>
            <a href="#/price">Look</a>
          </dt>
          <dd>
            Pick a token, or paste a contract. See how old its price is, if a second company agrees, and what our check
            would say now. Read from the main network.
          </dd>
        </div>
        <div>
          <dt>
            <a href={`${DOCS}USE-IT.md`}>Ask or run</a>
          </dt>
          <dd>
            Your app asks one address, or your script runs one command before it pays. The answer is <code>ok</code>,{" "}
            <code>would_stop</code> or <code>cannot_judge</code>. It only warns.
          </dd>
        </div>
        <div>
          <dt>
            <a href="#/app">Build it in</a>
          </dt>
          <dd>
            One line in your contract. If the price can't be trusted, the whole call fails and nothing is paid. Test
            network only, unaudited, and no project uses it.
          </dd>
        </div>
      </dl>
      <p>The rule misses some attacks and gives false alarms.</p>
      {readers && (
        <p>
          {readers.all} awake contracts on the main network rely on a price feed, {readers.one_company} of them on one
          company's. {readers.used} were used in the 7 days before {date(Date.parse(readers.to) / 1000)}, and{" "}
          {readers.no_pool} are no lending pools. None of them asked us, and none is a customer.{" "}
          <a href={`${DOCS}WHO-READS-PRICES.md`}>How we counted</a>
        </p>
      )}
    </Section>
    <Section
      id="ask"
      title="The same, for your own app"
      note={<p>Three free addresses. No key, open to any website. They can be slow or down.</p>}
    >
      <dl className="rows">
        <div>
          <dt>
            <a href={`${API}price?asset=XLM`}>Is this price fit to use now?</a>
          </dt>
          <dd>
            <code>/api/price?asset=XLM</code> The answer is <code>ok</code>, <code>would_stop</code> or{" "}
            <code>cannot_judge</code>, with the reason. For a token's name or address.
          </dd>
        </div>
        <div>
          <dt>Are a pool's prices normal now?</dt>
          <dd>
            <code>/api/verdict?pool=C…</code> The same three answers, for each token of the pool. For pools on Blend's
            code.
          </dd>
        </div>
        <div>
          <dt>
            <a href={`${API}account?address=${LENDER}`}>Where does an account lend?</a>
          </dt>
          <dd>
            <code>/api/account?address=G…</code> The link asks about a public vault. The answer names each opened pool
            that holds its money, how much, and how that pool checks a price.
          </dd>
        </div>
      </dl>
      <p>They only read, and stop nothing. The first two ask the same rule as above.</p>
    </Section>
  </>
);
