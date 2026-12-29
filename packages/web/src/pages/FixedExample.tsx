import fixedJson from "../generated/fixed.json";
import poolLogJson from "../generated/poollog.json";
import type { FixedExample, PoolLog } from "../lib/data";
import { count, date, dateTime, int } from "../lib/format";
import { Section } from "../ui";

export const fixed = fixedJson as unknown as FixedExample | null;

const log = poolLogJson as unknown as PoolLog | null;
const stops = (n: number) => `It would have stopped borrowing ${n === 1 ? "once" : `${int(n)} times`}`;

function Watching({ l }: { l: PoolLog }) {
  return (
    <>
      <h3>Watching this pool</h3>
      {l.first_live_ts !== null && (
        <p>
          Watching since {dateTime(l.first_live_ts)} UTC: {count(l.live, "price update")} judged on arrival.{" "}
          {stops(l.live_stops)}.{l.live < 288 && " That is less than a day of prices, too little to conclude anything."}
        </p>
      )}
      {l.backfilled > 0 && (
        <p>
          Another {count(l.backfilled, "older update")} {l.backfilled === 1 ? "was" : "were"} fetched and judged
          afterwards, so this doesn't show what a live watch would have caught. {stops(l.backfilled_stops)} on those.
        </p>
      )}
      {l.missing_rounds > 0 && <p>{count(l.missing_rounds, "update")} missing from the log.</p>}
      <p className="muted">
        This only reads. The pool is not connected to Firebreak. From <code>eval/live-shadow-fixed-v2.1.jsonl</code>, as
        it was when this site was built.
      </p>
    </>
  );
}

/** What eval/fixed-v2.1-example.md found, in its own terms: Shadow only, and no evidence that a live policy would have helped. */
export function FixedV21({ e }: { e: FixedExample }) {
  const of = (name: string) => e.reserves.find((r) => r.reserve === name);
  const xlm = of("XLM"),
    eurc = of("EURC");
  if (!xlm?.required) return null;
  const caught = e.reserves.some((r) => r.without.bad_prints_caught || r.required?.bad_prints_caught);
  const days = Math.floor((xlm.last_ts - xlm.later_from_ts) / 86_400),
    months = Math.floor((xlm.last_ts - xlm.first_ts) / (30.44 * 86_400));
  return (
    <Section
      id="fixed"
      title="FixedV2.1: watch it in Shadow only"
      note={
        <>
          {e.label.map((l) => (
            <p key={l}>
              <strong>{l}.</strong>
            </p>
          ))}
          <p>
            Prices from {date(xlm.first_ts)} to {date(xlm.last_ts)}. From <code>eval/fixed-v2.1-example.md</code>
          </p>
        </>
      }
    >
      <p>
        <strong>We recommend Shadow only for this pool.</strong>{" "}
        {caught
          ? ""
          : `In ${months} months the feed it reads had no bad price that we could find, so nothing here shows that a live policy would have helped.`}
      </p>
      <p>
        The pool's own price check accepts one step of up to {xlm.max_dev_pct}% on XLM and {eurc?.max_dev_pct}% on USDC
        and EURC.
      </p>
      <p>
        XLM: our rule had {count(xlm.required.false_alarms, "false alarm").replace(/^0 /, "no ")} in the last {days}{" "}
        days when a second price had to disagree first, against {xlm.without.false_alarms} without one.
      </p>
      {eurc?.required && eurc.required.needs_the_dao > 0 && (
        <p>
          EURC: with a second price there was {count(eurc.required.false_alarms, "false alarm")}, because the second
          price was wrong and the pool's own was right. Only the owners could have ended that stop. So the policy file
          uses a second price for XLM only.
        </p>
      )}
      {log && log.pool === e.pool && <Watching l={log} />}
    </Section>
  );
}
