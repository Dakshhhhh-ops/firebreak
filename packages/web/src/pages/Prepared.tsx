import { count, date, int } from "../lib/format";
import { oneOnOne, race, type Race } from "../lib/race";
import { Key, Missing, Section, Split, Table } from "../ui";

const DOC = "https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/RACE.md";
const BOT: Record<string, string> = {
  today: "Our earlier bot",
  fast1: "Our new bot",
  fast4: "Our new bot",
  duel4: "Our new bot",
};

/** Our bot against an attacker who has the loan signed before the bad price comes. */
export function Prepared() {
  if (!race)
    return (
      <Section id="prepared" title="Against a prepared attacker">
        <Missing file="eval/race.json">The race has not been run.</Missing>
      </Section>
    );
  const { setups, february, sent, sent_in_first_ledger: first } = race;
  return (
    <Section
      id="prepared"
      title="Against a prepared attacker"
      note={
        <>
          <p>
            Stellar's test network, {date(race.first_ts)}
            {date(race.last_ts) !== date(race.first_ts) && ` to ${date(race.last_ts)}`}. Our own pools, with one bad
            price per round.
          </p>
          <p>
            Counted from <code>eval/race.json</code>. Trial rounds before the test are left out.
          </p>
        </>
      }
    >
      <p>
        <strong>The emergency stop alone does not reliably beat a prepared attacker.</strong> This one had the loan
        signed before the bad price came and sent it on sight.
        {oneOnOne && ` With one trigger against one attack, ${oneOnOne}.`}
      </p>
      <Key
        items={[
          ["lost", "Attacker first: the loan was paid out"],
          ["held", "Our stop first: the loan was refused"],
        ]}
      />
      <Table stack label="Who was first in each setup">
        <thead>
          <tr>
            <th>Setup</th>
            <th className="bar-col">Who was first</th>
            <th>Attacker won</th>
            <th>Our stop won</th>
          </tr>
        </thead>
        <tbody>
          {setups.map((s) => {
            const name = `${BOT[s.id] ?? s.id}, ${count(s.triggers, "trigger")} against ${count(s.attacks, "attack")}`,
              held = s.rounds - s.attacker_won;
            return (
              <tr key={s.id}>
                <td className="lead">{name}</td>
                <td className="bar-col">
                  <Split
                    label={name}
                    parts={[
                      { name: "Attacker first", value: s.attacker_won, tone: "lost" },
                      { name: "Our stop first", value: held, tone: "held" },
                    ]}
                  />
                </td>
                <td data-l="Attacker won">
                  <strong>
                    {s.attacker_won} of {s.rounds}
                  </strong>
                </td>
                <td data-l="Our stop won">
                  <strong>
                    {held} of {s.rounds}
                  </strong>
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      <p>
        Stellar shuffles the transactions inside a ledger, so once both sides are in the same one, being faster or
        paying more doesn't decide who goes first.{" "}
        {first === sent ? `All ${int(sent)}` : `${int(first)} of ${int(sent)}`} attacks and triggers landed in the first
        ledger after the price.
      </p>
      {race.void_rounds > 0 && (
        <p>{count(race.void_rounds, "round was", "rounds were")} void and not counted. The reasons are in the file.</p>
      )}
      <h3>What does help: a check inside the pool</h3>
      <p>
        Some pools refuse a price that jumps too far from the one before. That check holds for one round, because a
        second price that is just as wrong matches the first. Our stop uses that round to stop borrowing. If the wrong
        price is small enough to pass the check, there is no head start.
      </p>
      {february && <February f={february} />}
      <p>
        <a href={DOC} target="_blank" rel="noreferrer">
          Rules, every setup and how to check the results
        </a>
      </p>
    </Section>
  );
}

const February = ({ f }: { f: NonNullable<Race["february"]> }) => (
  <>
    <p>
      We repeated February's case with two pools that have this check, {f.rounds} times. The attacker tried in every
      ledger.
    </p>
    <dl className="facts">
      <dt>
        {f.paid_with_check_only} of {f.rounds}
      </dt>
      <dd>times the pool with only its own check paid the attacker.</dd>
      <dt>
        {f.paid_with_firebreak} of {f.rounds}
      </dt>
      <dd>times the pool that also had our stop paid the attacker.</dd>
      <dt>
        {f.stopped_before_second} of {f.rounds}
      </dt>
      <dd>
        times the stop landed before the second bad price
        {f.lead_s &&
          `, ${f.lead_s[0] === f.lead_s[1] ? f.lead_s[0] : `${f.lead_s[0]} to ${f.lead_s[1]}`} seconds ahead of it`}
        .
      </dd>
    </dl>
    <p>Our rounds were about 60 seconds apart. In February they were about 300.</p>
  </>
);
