import type { MouseEvent, ReactNode } from "react";
import { PageHead } from "../PageHead";
import { count, date, int, usd } from "../lib/format";
import { NINE } from "../lib/door";
import { finish } from "../lib/done";
import { HELD } from "../lib/door";
import { type Answer, facts, rows, type Shown } from "../lib/lies";
import { oneOnOne } from "../lib/race";
import { WRONG } from "../lib/wrong";
import { Section, Tx } from "../ui";
import "../gets-through.css";

const REPO = "https://github.com/Dakshhhhh-ops/firebreak",
  FILE = `${REPO}/blob/main/`;
const TESTS = `${FILE}contracts/firebreak-door/src/test/`;
const { story, test: ours, honest, one_source: one, all_sources: all, simulated } = facts;
const cents = (n: number) => `$${n.toFixed(2)}`;
/** Minutes until every price that the lock looks back at is false: the newest and those before it, one every five minutes. */
const WINDOW = facts.records * facts.round_minutes;
/** At a new source: minutes from the first false price to the one that pays. Honest people wait as long. */
const NEW_FEED = (ours.new_feed - 1) * facts.round_minutes;
const span = (c: { from: string; until: string }) =>
  `${date(Date.parse(c.from) / 1000)}, ${c.from.slice(11, 16)}, to ${date(Date.parse(c.until) / 1000)}, ${c.until.slice(11, 16)} UTC`;
const Test = ({ file, name }: { file: string; name: string }) => (
  <a href={TESTS + file} title={name} aria-label={`The test: ${name.replaceAll("_", " ")}`}>
    The test
  </a>
);

const hours = (rounds: number) => {
  const m = rounds * facts.round_minutes;
  return `${Math.floor(m / 60)} hours and ${m % 60} minutes`;
};

const Limits = (
  <a
    href={`${FILE}contracts/firebreak-switch/src/test/limits.rs`}
    title="collateral_still_leaves_at_a_false_price"
    aria-label="The test: collateral still leaves at a false price"
  >
    The test
  </a>
);
/** The words for each row of lib/lies.ts. `tried` (left out if it never ran on the test network) and one proof stand in the row, `story` opens on a press. */
const WORDS: Record<string, { name: string; tried?: string; proof: ReactNode; story: ReactNode }> = {
  "all-long": {
    name: `Every price source lies, for ${WINDOW} minutes or longer`,
    tried: "At all three on the test network",
    proof: <Tx hash={story.lost.hash} />,
    story: (
      <>
        <p>
          Then the lock has no true price left to compare with. The current lock paid out{" "}
          {story.lost.got!.replace(/(\.\d\d)\d+/, "$1")}, worth {cents(story.lost.usd)}, for security worth{" "}
          {cents(story.lost.security_usd)}. The next loan met the hourly limit and was refused:{" "}
          <Tx hash={story.next.hash} />. {NINE}
        </p>
        <p>
          We wrote the false prices seconds apart, not over {WINDOW} real minutes. At Reflector, the price source that
          both real pools read, it would take {ours.reflector[1]} minutes, because it hands out one more old price.
        </p>
        <p>
          The earlier lock paid {usd(story.old_lost.usd)} of test money this way: <Tx hash={story.old_lost.hash} />. A
          pool without a lock paid too: <Tx hash={facts.no_lock.always} />.{" "}
          <Test file="worst.rs" name="it_pays_when_the_lie_fills_the_window_and_the_ceiling_still_holds" /> tries lies
          of {ours.long.join(" and ")} rounds.
        </p>
        <p>
          <a href="#/rob/always">Tell this lie yourself</a>, and see both pools pay.
        </p>
      </>
    ),
  },
  "all-climb": {
    name: "Every price source climbs slowly, at the same time",
    proof: <Test file="worst.rs" name="a_climb_of_both_sources_waits_19_rounds_longer" />,
    story: (
      <p>
        No single step looks odd. In our test the price rose by {ours.climb[0]}% a round. After {ours.climb[2]} rounds
        the earlier lock lent more than the security was worth. The current lock only makes it take longer: there it was
        after {ours.climb[1]}.
      </p>
    ),
  },
  silent: {
    name: "Every price source goes silent, then lies",
    proof: <Test file="worst.rs" name="a_gap_shortens_the_lie_if_the_feed_forgets_what_was_before" />,
    story: (
      <p>
        After a long silence the lock no longer sees a true price. We asked the program of Reflector, the price source
        that both real pools read, what it hands out then. If prices had been missing for {hours(ours.silence.from)} or
        longer, {ours.silence.rounds} false rounds were enough. That is {ours.silence.minutes} minutes from the first
        false price to the last. After up to {hours(ours.silence.until)} it was still {ours.silence.full_minutes}.
        Before we changed a setting on 28 December, {ours.silence.before_minutes} minutes could be enough.{" "}
        <a href={`${FILE}eval/big-tests/GAPS.md`}>Every silence we tried</a>.
      </p>
    ),
  },
  "new-feed": {
    name: "A new price source lies from its first price on",
    proof: <Test file="worst.rs" name="a_feed_with_nothing_before_the_lie_pays_as_soon_as_the_policy_allows" />,
    story: (
      <p>
        There never was a true price to compare with. In our test it paid after {NEW_FEED} minutes, when the lock had
        the {facts.min_history} earlier prices that it asks for.
      </p>
    ),
  },
  "own-past": {
    name: "A price source makes up its own past",
    proof: <Test file="worst.rs" name="a_feed_that_makes_up_its_past_pays_at_once" />,
    story: (
      <p>
        Its program hands out a whole row of old prices that never existed, and the second source agrees. It paid at
        once.
      </p>
    ),
  },
  "take-out": {
    name: "Somebody in debt takes their security out, where the lock can't see it",
    tried: `${count(one.out.attempts, "time")} without a lock, in a test with the earlier one`,
    proof: Limits,
    story: (
      <p>
        That is so at pools whose owners can only switch new loans on or off. There this request doesn't have to pass
        the lock. We ran it with the earlier lock. The current lock can't help, because the request never reaches it.
        The pool without a lock let it go in {one.out.paid} of {one.out.attempts} tries on the test network, the last
        one: <Tx hash={one.out.tx} />. Where the lock runs the whole pool, it refused this while one source lied.
      </p>
    ),
  },
  small: {
    name: "A small lie that stays inside the tolerance",
    proof: <Test file="attacks.rs" name="honest_sources_that_differ_leave_no_debt_open" />,
    story: (
      <p>
        The two price sources may be {facts.second_source_pct}% apart, or honest people would be refused all day. In our
        test the loan came to {usd(ours.tolerance[0])} instead of {usd(ours.tolerance[1])}, against security worth{" "}
        {usd(ours.tolerance[2])}. The security still covered it.
      </p>
    ),
  },
  still: {
    name: "Every price source repeats an old price while the real one moves",
    proof: <Test file="worst.rs" name="the_old_price_after_a_real_fall" />,
    story: (
      <p>
        Nothing jumps, so nothing looks wrong. In our test the real price of a token halved, and both sources went on
        with the old one. For {ours.old_price[0]} tokens both locks lent {usd(ours.old_price[1])}.{" "}
        {usd(ours.old_price[2])} would have been right.
      </p>
    ),
  },
  "all-short": {
    name: `Every price source lies suddenly, for less than ${WINDOW} minutes`,
    tried: `${count(all.old.attempts, "time")} at the earlier lock, ${int(all.new.attempts)} at the current one`,
    proof: <Tx hash={story.new.hash} />,
    story: (
      <>
        <p>
          The current lock still sees true prices from before the lie, and counts with those. In the simulation it paid
          at some moments all the same, for example right after a real, hard price move. From {span(all)}, the earlier
          lock paid in {int(all.old.paid)} of {count(all.old.attempts, "attack")} on the test network, the current one
          in {int(all.new.paid)} of {int(all.new.attempts)}.{" "}
          <a href={`${REPO}/tree/worst-price-log`}>The log goes on</a>.
        </p>
        <p>
          The same request at both: <Tx hash={story.old.hash} /> paid, the one above was refused. {NINE} A pool without
          a lock paid this lie: <Tx hash={facts.no_lock.all} />.{" "}
          <Test file="worst.rs" name="it_pays_when_the_lie_fills_the_window_and_the_ceiling_still_holds" /> tries{" "}
          {ours.short.slice(0, -1).join(", ")} and {ours.short.at(-1)} rounds.
        </p>
      </>
    ),
  },
  "one-short": {
    name: "One price source lies, for one round",
    tried: `${count(one.open.attempts, "time")} without a lock, ${int(one.lock.attempts)} at the earlier one`,
    proof: <Tx hash={one.lock.tx} />,
    story: (
      <p>
        A round is {facts.round_minutes} minutes. The other source tells the truth. From {span(one)}, the pool without a
        lock paid in {int(one.open.paid)} of {count(one.open.attempts, "attack")} on the test network,{" "}
        {usd(one.open.usd)} of test money. For example <Tx hash={one.open.tx} />. The earlier lock paid in{" "}
        {int(one.lock.paid)} of {int(one.lock.attempts)}. <a href={`${REPO}/tree/attack-log`}>The log goes on</a>. The
        current lock: <Test file="prices.rs" name="a_bad_price_is_refused_and_recorded" />.
      </p>
    ),
  },
  "one-long": {
    name: "One price source lies for hours",
    tried: "On the test network",
    proof: <Tx hash={story.held.hash} />,
    story: (
      <p>
        After a while its own past looks normal. The other source still disagrees. On the test network the earlier lock
        refused, with every price of one source false. For the current lock there is a test:{" "}
        <Test file="prices.rs" name="a_bad_price_held_for_hours_never_passes" />.
      </p>
    ),
  },
  "one-climb": {
    name: "One price source climbs step by step",
    tried: `${ours.one_climbs[2]} rounds in a test`,
    proof: (
      <a
        href={`${FILE}eval/second-sources/README.md#a-feed-that-climbs-and-two-that-climb-together`}
        aria-label="The test: a feed that climbs"
      >
        The test
      </a>
    ),
    story: (
      <p>
        The other source tells the truth. In our test one source rose by {ours.one_climbs[0]}% a round. The pool without
        a lock paid too much from round {ours.one_climbs[1]} on. The earlier lock refused in all {ours.one_climbs[2]}{" "}
        rounds.
      </p>
    ),
  },
  missing: {
    name: "A price is missing or too old",
    proof: <Test file="prices.rs" name="missing_stale_or_too_little_history_is_refused" />,
    story: <p>Older than {facts.max_age_minutes} minutes counts as missing.</p>,
  },
};

const LABEL: Record<Answer, [string, string]> = {
  paid: ["Paid", "lost"],
  some: ["At times", "lost"],
  refused: ["Refused", "held"],
  "not run": ["Not run", ""],
};
const PAYS: Answer[] = ["paid", "some"];
const Said = ({ a }: { a: Answer }) => (
  <span className={`tag ${LABEL[a][1] && `fill-${LABEL[a][1]}`}`}>{LABEL[a][0]}</span>
);
/** A visitor who has opened a loss, its story or its proof, has finished this page. */
const opened =
  (what: string) =>
  ({ target }: MouseEvent) => {
    const link = (target as Element).closest<HTMLAnchorElement>("a, summary");
    if (link) finish("limits", what, link.href?.match(/\b[0-9a-f]{64}$/)?.slice() ?? []);
  };
const share = (n: number, of: number) => {
  const p = (100 * n) / of;
  return p === 0 || p === 100
    ? `${p}%`
    : p > 99.9
      ? "over 99.9%"
      : p < 0.01
        ? "under 0.01%"
        : `${p < 10 ? p.toPrecision(2) : p.toFixed(1)}%`;
};

/** Roles are named because on phones the rows are laid out as blocks, and some browsers then forget that it is a table. */
export function Lies({ list }: { list: Shown[] }) {
  return (
    <table role="table" className="kinds">
      <caption>
        The lies that beat us come first. "Paid": the thief got more than they should have. "At times": it paid at some
        moments of a simulation. "Not run": we didn't try it there.
      </caption>
      <thead role="rowgroup">
        <tr role="row">
          {["The lie", "No lock", "Earlier lock", "The current lock", "How often we tried it, and a proof"].map((h) => (
            <th role="columnheader" scope="col" key={h}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup">
        {list.map((lie) => {
          const { name, tried, proof, story } = WORDS[lie.id],
            moments = lie.counts.length > 0 && `imulated at ${int(facts.moments ?? 0)} moments`;
          return (
            <tr
              role="row"
              key={lie.id}
              onClick={
                PAYS.includes(lie.new)
                  ? opened(`You saw a lie that gets paid: ${name.replace(/^./, (a) => a.toLowerCase())}.`)
                  : undefined
              }
            >
              <th role="rowheader" scope="row">
                {name}
              </th>
              {(
                [
                  ["No lock", lie.none],
                  ["Earlier lock", lie.old],
                  ["The current lock", lie.new],
                ] as const
              ).map(([h, a]) => (
                <td role="cell" data-l={h} key={h}>
                  <Said a={a} />
                </td>
              ))}
              <td role="cell">
                <p>
                  {tried
                    ? tried + (moments ? `, and s${moments}` : "")
                    : moments
                      ? `S${moments}`
                      : "Not on the test network"}
                  . {proof}
                </p>
                <details>
                  <summary aria-label={`The story: ${name}`}>The story</summary>
                  {story}
                  {lie.counts.map((s) => (
                    <p key={s.kind}>
                      Simulated,{" "}
                      {s.kind.replace(/^A alone/, "one source alone").replace(/^A and B/, "two of three sources")}:{" "}
                      {int(s.all)} lies. The earlier lock paid in {share(s.all - s.old_stopped, s.all)}, the current one
                      in {share(s.all - s.new_stopped, s.all)}.
                    </p>
                  ))}
                </details>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// What is left of the old page about limits: plain-word versions of docs/DOOR.md, docs/SPEC.md and docs/handoff/contracts.md.
const LOCK: [string, ReactNode][] = [
  [
    "Whoever makes one price source wrong can stop new loans.",
    "Adding security, repaying and leaving without a debt go on.",
  ],
  [
    "Anybody can use up the hourly limit.",
    "Then nobody else gets a loan for one to two hours. It costs little more than fees. The owners can raise the limit; behind the owner delay, the raise waits the delay.",
  ],
  [
    "Some settings switch it off.",
    <>
      If a pool counts a token's worth as security in full, at 100%, a false price can get past any lock of ours. And
      the current lock looks back only as far as the owners tell it to.{" "}
      <a href={`${FILE}docs/WORST-PRICE.md#what-it-doesnt-stop`}>Both are explained here</a>.
    </>,
  ],
  [
    "It needs full control of the pool.",
    <>
      Otherwise it protects less, as the table shows. A pool gets out only if the lock gives it back. That is one call
      by the owners, <code>give_back</code>, and it asks for no price. If their key is lost, nobody can take the pool
      back.
    </>,
  ],
  [
    "With EURC it refuses everybody.",
    <>
      That is our sample vault with the check, on{" "}
      <a href={`${FILE}docs/ANY-APP.md#on-a-copy-of-the-real-feeds`}>a copy of the main network's real feeds</a>. The
      check takes no second price older than ten minutes, and RedStone writes the EURC price only after it moves by a
      tenth of a percent or after half a day.
    </>,
  ],
  [
    "Nobody outside has audited it, and it runs on the test network only.",
    <>
      A mistake in it would be a mistake in the pool's own controls. We list{" "}
      <a href={`${FILE}docs/DOOR-ATTACKS.md`}>what we tried against it</a>, and what worked.
    </>,
  ],
];
const STOP: [string, string][] = [
  [
    "Alone, it doesn't reliably beat a prepared thief.",
    `Somebody has to press it, and that has to land before the loan. If both arrive in the same moment, Stellar shuffles them.${oneOnOne ? ` In our test with one stop against one attack, ${oneOnOne}.` : ""}`,
  ],
  [
    "It does not reopen a pool that others have closed.",
    "That stays the owners' decision. The only stop it can lift is one it made itself.",
  ],
  [
    "Someone can cause a false stop cheaply.",
    "In a market with little trading, one small trade can move the price. Then nobody gets a new loan until prices recover and somebody reopens the pool. Taking money out and repaying still work.",
  ],
  [
    "Slow changes get through.",
    "It compares a price with recent prices. If the price moves a little at a time, the recent prices move too. Once more than half of them are false, the false price looks normal.",
  ],
  [
    "Taking money out goes on, also at a false price.",
    "Somebody who already has a loan can take good security out while a false price makes the rest look like enough.",
  ],
  ["A real crash also sets it off.", "Until the price is back at its old level, only the owners can reopen the pool."],
  [
    "The true price can look false.",
    "After a lie that lasted, the true price is the one that looks odd. The pool then stays closed until the owners act. A second price source prevents this, and three or more are better.",
  ],
  ["Some pools can't use it.", "If the key of a pool's owners is gone for good, nobody can give it control."],
  [
    "Nobody outside has audited it either.",
    "It has a mode in which it only watches and needs no control. Start there.",
  ],
];

const small = simulated?.filter((s) => s.honest) ?? [];

export const GetsThrough = () => (
  <>
    <PageHead tool="limits">
      <h1>What gets through</h1>
      <p className="lede">
        <strong>
          A fake price gets past our lock if every price source it asks has shown it for {WINDOW} minutes, if all of
          them climb slowly together, or if all of them go on repeating an old one.
        </strong>{" "}
        Then only a limit on how much may leave the pool in an hour is left.
      </p>
      <p>
        {HELD} Here is a loan that{" "}
        <a
          href={`https://stellar.expert/explorer/testnet/tx/${story.lost.hash}`}
          onClick={opened("You saw a loan that our lock paid at a false price.")}
        >
          the lock paid at a false price
        </a>
        , and one that <a href={`https://stellar.expert/explorer/testnet/tx/${story.new.hash}`}>it refused</a>.
      </p>
    </PageHead>
    <section className="section wide" aria-labelledby="lies">
      <h2 id="lies">Every kind of lie we tried</h2>
      <p>
        Our earlier lock stands in front of a pool that lends money. It lends only if two price sources agree. The
        current lock also asks if the borrower's security would cover the loan at the worst of the last{" "}
        {facts.records + 1} prices.
      </p>
      <Lies list={rows(simulated)} />
      {simulated ? (
        <p>
          <strong>The simulated lies</strong> are false prices put into 13 months of real ones, at every moment. Nobody
          sent them to a network. "Paid" there means that a loan was worth more than its security.{" "}
          <a href={`${FILE}eval/big-tests/RULES.md`}>How we counted</a>. Our separate count of sudden lies has a few
          more moments, {int(facts.sudden_moments)}: its lies are shorter, so they fit closer to the end of the saved
          prices.
        </p>
      ) : (
        <div className="missing">
          <p>
            <strong>Not here yet: the big count.</strong> A program is trying these lies at every moment of 13 months of
            real prices. We expect it to find more that get through. This page will show the counts in the same rows,
            good or bad.
          </p>
        </div>
      )}
      <p>
        A pool without a lock takes whatever price it is told. The current lock makes every check of the earlier one and
        adds one more. So the earlier lock pays wherever the current one pays, and the current one refuses wherever the
        earlier one refuses. One row looks different: after a silence the earlier lock paid only "At times". It refused
        one of the four lies that we simulated there, as the current one did, and paid the three others at nearly every
        moment.
      </p>
      <p>
        <strong>Not in the table:</strong> liquidations. A liquidation is the forced sale of somebody's security when
        their debt looks too large. Liquidators who fill and repay in one request go through. A liquidator who keeps the
        debt goes through in a real crash, when every second source agrees, and only if the debt is still covered at the
        worst recent prices. A pushed price that one source contradicts is still refused.
      </p>
    </section>
    <Section id="words" title="What the words mean">
      <dl className="rows">
        <div>
          <dt>Pool</dt>
          <dd>
            A program on the Stellar network that lends out people's money. Our test pools run the code of Blend, which
            real pools use too.
          </dd>
        </div>
        <div>
          <dt>Security</dt>
          <dd>What a borrower leaves in the pool until the loan is repaid. Others call it collateral.</dd>
        </div>
        <div>
          <dt>Price source</dt>
          <dd>
            A program that tells the pool what a token is worth, about every {facts.round_minutes} minutes. Each new
            price is a round. Others call it a feed.
          </dd>
        </div>
        <div>
          <dt>Earlier lock</dt>
          <dd>It stands in front of a pool. It lends only if two price sources agree.</dd>
        </div>
        <div>
          <dt>The current lock</dt>
          <dd>
            The same, and the security must also cover the loan at the worst of the last {facts.records + 1} prices.
          </dd>
        </div>
      </dl>
      <p>
        Both locks run on Stellar's test network only, where money is worth nothing. No real pool uses them, and nobody
        outside has audited them.
      </p>
    </Section>
    <Section
      id="honest"
      title="Honest people we refuse"
      note={
        <p>
          Real loans from {honest.days[0]} to {honest.days[1]} December 2026 at the two real pools that lend. They don't
          use the lock. We worked out afterwards what it would have said. Loans repaid in the same moment aren't
          counted, because the lock lets them pass. <a href={`${FILE}eval/worst-price/README.md`}>The study</a>.
        </p>
      }
    >
      <p className="status">
        Of {honest.loans} real loans, the current lock would have refused {honest.by_limit + honest.by_rule}.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">What it would have said</th>
            <th scope="col">Loans</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Refused by the limit per hour</th>
            <td>{honest.by_limit}</td>
          </tr>
          <tr>
            <th scope="row">Refused by the new check, at the worst of the last {facts.records + 1} prices</th>
            <td>{honest.by_rule}</td>
          </tr>
          <tr>
            <th scope="row">Lent</th>
            <td>{honest.past_limit - honest.by_rule}</td>
          </tr>
        </tbody>
      </table>
      <p>
        <strong>That is more than we wanted.</strong> The new check refused {honest.by_rule} of the {honest.past_limit}{" "}
        loans that it saw, or {honest.pct}%. We had aimed for less than {honest.target_pct}%. Together with requests to
        take security out it is {honest.requests_refused} of {honest.requests}, or {honest.requests_pct}%. That was the
        count we had planned.
      </p>
      {small.length > 0 && (
        <>
          <p>
            <strong>Whoever borrows all that the pool allows is refused most of the time.</strong> We simulated honest
            loans at every moment of 13 months:
          </p>
          <table>
            <thead>
              <tr>
                {["Simulated honest loans", "Earlier lock refused", "The current lock refused"].map((h) => (
                  <th scope="col" key={h}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {small.map((s) => (
                <tr key={s.kind}>
                  <th scope="row">
                    {s.kind.replace(/^honest loans at (\d+%) of what Blend allows$/, "At $1 of what the pool allows")}
                  </th>
                  <td>{share(s.old_stopped, s.all)}</td>
                  <td>{share(s.new_stopped, s.all)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <h3>What it costs somebody</h3>
      <dl className="limits">
        <div>
          <dt>A refusal at the edge</dt>
          <dd>
            They all asked for nearly the most that the pool allows. None was for more than {usd(honest.largest_usd)}.{" "}
            {honest.if_smaller === 5 ? "Five" : honest.if_smaller} would have passed if they had been up to 1% smaller.
          </dd>
        </div>
        <div>
          <dt>A little less on a normal day</dt>
          <dd>
            Somebody can borrow about {honest.less[0]}% less. At one moment in {honest.less[1]} it is {honest.less[2]}%
            or more.
          </dd>
        </div>
        <div>
          <dt>A smaller loan after a price rise</dt>
          <dd>
            Somebody brings security worth $1,000, and its price really rises by {honest.after_rise[0] - 100}%. For{" "}
            {WINDOW} minutes they can borrow {usd(honest.after_rise[2])} instead of {usd(honest.after_rise[1])}.
          </dd>
        </div>
        <div>
          <dt>{WINDOW} minutes for one wrong price</dt>
          <dd>
            If the first price source shows that security at {honest.after_lie[0]}% of its worth for a single round,
            they can borrow {usd(honest.after_lie[2])} instead of {usd(honest.after_lie[1])} for {WINDOW} minutes.
          </dd>
        </div>
        <div>
          <dt>One to two hours when the limit is used up</dt>
          <dd>Then nobody gets a new loan, whoever used it up.</dd>
        </div>
      </dl>
      <h3>Price sources without enough history</h3>
      <dl className="limits">
        <div>
          <dt>A new token waits</dt>
          <dd>
            The lock asks for {facts.min_history} of the {facts.records} prices before the newest. With a new source
            nobody gets a loan for the first {NEW_FEED} minutes.
          </dd>
        </div>
        <div>
          <dt>After a gap everybody waits</dt>
          <dd>
            When prices were missing, there are no loans on that token until enough of them are back, and people who owe
            it can't take security out. After ten missing prices that takes {honest.after_ten[0] * facts.round_minutes}{" "}
            minutes. With the setting we had before it would be {honest.after_ten[1]}. At the price source that both
            real pools read, that would have been {int(honest.gaps[0])} rounds in 13 months, together {honest.gaps[1]}{" "}
            days. Before, it would have been {honest.gaps[2]} rounds.
          </dd>
        </div>
        <div>
          <dt>A token without a real price source gets no loan</dt>
          <dd>
            In another count, of {honest.unjudged[0]} real loans at three pools, the lock couldn't judge{" "}
            {honest.unjudged[1]} and would have refused them. One token there always had the same made-up price.{" "}
            <a href={`${FILE}eval/real-loans/README.md`}>The count</a>.
          </dd>
        </div>
        <div>
          <dt>Tokens with little trading don't fit</dt>
          <dd>
            For {honest.thin[0]} of {honest.thin[1]} tokens our price check isn't usable with its present numbers. Their
            prices jump or go missing too often.{" "}
            <a href={`${FILE}eval/README.md#which-assets-the-rule-fits`}>Token by token</a>.
          </dd>
        </div>
      </dl>
    </Section>
    <Section
      id="wrong"
      title="Where we were wrong"
      note={<p>Our own mistakes that we found, the newest first. Dates are in UTC.</p>}
    >
      <ol className="wrong">
        {WRONG.map((w) => (
          <li key={w.what}>
            <time dateTime={w.date}>{date(Date.parse(w.date) / 1000)}</time>
            <div>
              <h3>{w.what}</h3>
              <p>
                {w.did}{" "}
                <a href={`${FILE}${w.file}${w.anchor ? `#${w.anchor}` : ""}`} aria-label={`Where we say so: ${w.what}`}>
                  Where we say so
                </a>
                {w.commit && (
                  <>
                    ,{" "}
                    <a href={`${REPO}/commit/${w.commit}`} aria-label={`The change: ${w.what}`}>
                      the change
                    </a>
                  </>
                )}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </Section>
    <Section id="beat" title="Beat it yourself">
      <p>
        Choose a lie, tell it to a pool without a lock and to one with the current lock, and see what each one pays. One
        of the lies gets past the lock. It is all test money, and you need no wallet.
      </p>
      <p className="actions">
        <a className="button" href="#/rob">
          Try to steal from it
        </a>
      </p>
      <p>
        Every way that we know is in <a href={`${FILE}docs/HOW-TO-BEAT-FIREBREAK.md`}>How to beat Firebreak</a>, most of
        them with a run or a test. Do you know another one? <a href={`${REPO}/issues/2`}>Tell us</a>.
      </p>
    </Section>
    <Section
      id="more"
      title="Every other limit"
      note={
        <p>
          The full lists are in <a href={`${FILE}docs/DOOR.md#limits`}>docs/DOOR.md</a> and{" "}
          <a href={`${FILE}SECURITY.md`}>SECURITY.md</a>.
        </p>
      }
    >
      <details>
        <summary>Of the lock</summary>
        <dl className="limits">
          {LOCK.map(([t, d]) => (
            <div key={t}>
              <dt>{t}</dt>
              <dd>{d}</dd>
            </div>
          ))}
        </dl>
      </details>
      <details>
        <summary>Of the emergency stop, our first idea</summary>
        <p>
          It is a button that makes a pool refuse all new loans. Anybody may press it, but it works only while the price
          looks false.
        </p>
        <dl className="limits">
          {STOP.map(([t, d]) => (
            <div key={t}>
              <dt>{t}</dt>
              <dd>{d}</dd>
            </div>
          ))}
        </dl>
      </details>
    </Section>
  </>
);
