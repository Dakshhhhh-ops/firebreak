// #/watch, the shadow watch: what lock v3's frozen price rule would have said each round, on real mainnet data, read-only.
// Counts per asset or overall only, from the committed records in src/lib/watch.ts; the same numbers are the field `watch` of /api/status.
import { PageHead } from "../PageHead";
import { count, duration, int } from "../lib/format";
import { ist, type Newest, type Second, useNewest, useSecond, watch, type Watch as W } from "../lib/watch";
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

/** The second forward test: its running count, read from the branch live-log-2. */
export function SecondView({ w, s, now }: { w: W; s: Second | null | undefined; now: number }) {
  const t = w.second_both_feeds!,
    gap = t.not_recorded;
  return (
    <>
      <p>
        The same frozen rule, the same feeds and assets, read from{" "}
        <a href={`${REPO}/blob/main/eval/forward/rule.json`}>the first test's rule file</a>, from {t.from_ist} with no
        end. One recorder, on GitHub: <a href={`${REPO}/blob/main/eval/forward-2/rule.json`}>its start</a>,{" "}
        <a href={`${REPO}/tree/live-log-2`}>its log</a>.
      </p>
      <p role="status">
        {s === undefined
          ? "Reading the running count…"
          : s === null
            ? "The running count could not be read just now."
            : s.rounds.possible === 0
              ? `Not started: the first round it counts is the one of ${ist(s.start_utc)}.`
              : `Test ${s.status} since ${ist(s.start_utc)}: ${int(s.rounds.possible)} rounds possible, ${int(s.rounds.live)} written down live, ${int(s.rounds.late)} late, ${int(s.rounds.missing)} missing. ${int(s.prices.live.judged)} prices judged live, ${count(s.prices.live.trips, "trip")}, ${count(s.alarms.length, "alarm")}, every alarm counted as false.${s.newest_round_utc ? ` Last round ${duration(Math.max(0, (now - Date.parse(s.newest_round_utc)) / 1000))} ago.` : ""}`}
      </p>
      {gap && (
        <p>
          The first test ended on {ist(gap.from)} by its own rule (
          <a href={`${REPO}/blob/main/eval/forward/RESULT.md`}>its result</a>
          ). From then until {ist(gap.to)} nobody recorded: that is a gap between the two tests, and it stays one.
        </p>
      )}
    </>
  );
}

export function WatchView({
  w,
  newest,
  second,
  now = Date.now(),
}: {
  w: W;
  newest: Newest | null | undefined;
  second?: Second | null | undefined;
  now?: number;
}) {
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
              <a href={`${REPO}/blob/main/.github/workflows/evidence-mainnet-replay-log.yml`}>its scheduled job</a>{" "}
              runs.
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
      {w.second_both_feeds && (
        <Section
          id="watch-second"
          title="The second forward test, running now"
          note={`since ${w.second_both_feeds.from_ist}`}
        >
          <SecondView w={w} s={second} now={now} />
        </Section>
      )}
      <Section
        id="watch-both"
        title="The first forward test, ended: both feeds, every opened pool's assets"
        note={b && `${b.from} to ${b.until}`}
      >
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
  return <WatchView w={watch()} newest={useNewest()} second={useSecond()} />;
}
