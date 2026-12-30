// #/watch, the shadow watch: what lock v3's frozen price rule would have said each round, on real mainnet data, read-only.
// Counts per asset or overall only, from the committed records in src/lib/watch.ts; the same numbers are the field `watch` of /api/status.
import { PageHead } from "../PageHead";
import { count, int } from "../lib/format";
import { type Newest, useNewest, watch, type Watch as W } from "../lib/watch";
import { Missing, Section, Table } from "../ui";

const REPO = "https://github.com/Dakshhhhh-ops/firebreak";

export function NewestLine({ n }: { n: Newest | null }) {
  return (
    <p role="status">
      {n
        ? `Newest run of the recorder: ${int(n.rounds)} rounds per asset up to ${n.newest_round}, ${count(n.false_refusals, "refused round")} in all.`
        : "The newest run of the recorder could not be read, so this page shows the copy in the repo."}{" "}
      <a href={`${REPO}/tree/mainnet-replay-log`}>Its log</a>.
    </p>
  );
}

export function WatchView({ w, newest }: { w: W; newest: Newest | null | undefined }) {
  const e = w.every_round,
    b = w.both_feeds;
  return (
    <>
      <PageHead tool="price" context="Real mainnet data, read-only">
        <h1>Shadow watch: what lock v3's frozen rule would have said, round by round</h1>
        <p className="lede">
          On real mainnet data, read-only. The rule refuses a price {w.rule}. The pools that read these feeds don't use
          Firebreak, so this is only what the rule would have said. Counts per asset or overall, nothing signed or sent.
          The same numbers are the field <code>watch</code> of <a href="/api/status">/api/status</a>.
        </p>
      </PageHead>
      <Section id="watch-every" title="Every round since a fixed start" note={e && `${e.feed}, from ${e.from}`}>
        {e ? (
          <>
            <p>
              Every five-minute round from {e.from} to {e.until_round}, judged again by{" "}
              <a href={`${REPO}/blob/main/eval/mainnet-replay/replay.ts`}>eval/mainnet-replay/replay.ts</a> each time{" "}
              <a href={`${REPO}/blob/main/.github/workflows/mainnet-replay-log.yml`}>its scheduled job</a> runs.
            </p>
            <Table label="Rounds per asset" stack>
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Rounds</th>
                  <th>Passed</th>
                  <th>Refused</th>
                  <th>Could not judge</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(e.by_asset).map(([a, t]) => (
                  <tr key={a}>
                    <th data-l="Asset">{a}</th>
                    <td data-l="Rounds">{int(t.rounds)}</td>
                    <td data-l="Passed">{int(t.passed)}</td>
                    <td data-l="Refused">{int(t.refused)}</td>
                    <td data-l="Could not judge">{int(t.unjudged)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <p>
              <strong>
                {e.refusals.length
                  ? `${count(e.refusals.length, "refused round")}, all for one reason: the price was ${w.rule}.`
                  : "No refused round."}
              </strong>{" "}
              {e.refusals.length > 0 && "We count every one as a false refusal and argue none away. Each of them:"}
            </p>
            {e.refusals.length > 0 && (
              <ul>
                {e.refusals.map((r) => (
                  <li key={r.at + r.asset}>
                    {r.at} UTC, {r.asset}, {r.off_pct}% from the median
                  </li>
                ))}
              </ul>
            )}
            {newest !== undefined && <NewestLine n={newest} />}
          </>
        ) : (
          <Missing file="eval/mainnet-replay/results.json">The every-round record is not in this build.</Missing>
        )}
      </Section>
      <Section id="watch-both" title="Both feeds, every opened pool's assets" note={b && `${b.from} to ${b.until}`}>
        {b ? (
          <p>
            Both Reflector feeds, every asset of every opened Blend pool that one of them prices, test {b.status}:{" "}
            {int(b.live)} of {int(b.rounds)} rounds written down live, {int(b.prices_judged)} prices judged,{" "}
            {int(b.passed)} passed, {int(b.refused)} refused,{" "}
            {int(Object.values(b.unjudged_by_reason).reduce((n, x) => n + x, 0))} could not be judged,{" "}
            <strong>{count(b.alarms, "alarm")}</strong>, every alarm counted as false. The rule was published before the
            first price: <a href={`${REPO}/blob/main/eval/forward/RESULT.md`}>the result</a>.
          </p>
        ) : (
          <Missing file="eval/forward/result.json">The record of both feeds is not in this build.</Missing>
        )}
      </Section>
    </>
  );
}

export function Watch() {
  return <WatchView w={watch()} newest={useNewest()} />;
}
