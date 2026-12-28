import { PageHead } from "../PageHead";
import { useEffect, useState } from "react";
import resultsJson from "../generated/results.json";
import etherfuseJson from "../generated/etherfuse.json";
import referenceJson from "../generated/reference.json";
import shadowJson from "../generated/shadow.json";
import thresholdsJson from "../generated/thresholds.json";
import {
  type FreezeRow,
  type Group,
  HAND_CHECK,
  handChecked,
  type PoolExample,
  type Reference,
  type Results,
  type Shadow,
  type Thresholds,
} from "../lib/data";
import { count, date, dateTime, duration, int, pct, price, short } from "../lib/format";
import { Key, Missing, Section, Split, Table } from "../ui";
import { fixed, FixedV21 } from "./FixedExample";
import { Prepared } from "./Prepared";

const results = resultsJson as unknown as Results | null;
const reference = referenceJson as unknown as Reference | null;
const etherfuse = etherfuseJson as unknown as PoolExample | null;
const shadow = shadowJson as unknown as Shadow | null;
const thresholds = thresholdsJson as unknown as Thresholds | null;

export function Evidence({ arg }: { arg: string }) {
  // "#/evidence/prepared" opens at that section.
  useEffect(() => {
    document.getElementById(arg)?.scrollIntoView();
  }, [arg]);
  return (
    <>
      <PageHead tool="evidence">
        <h1>Where the rule works, and where it fails</h1>
        <p className="lede">
          It is easy to build a detector for an attack you have already read about. So we fixed the thresholds using
          only prices from before {results ? date(results.holdout.first_ts) : "the attack"}, then ran them on everything
          that came after.
        </p>
        {thresholds && (
          <p className="bias">
            <strong>What this can't rule out.</strong> From the thresholds file, written before the test:{" "}
            {thresholds.known_bias}
          </p>
        )}
      </PageHead>
      {results ? (
        <>
          <FalseAlarms r={results} />
          <Attacks r={results} />
        </>
      ) : (
        <Missing file="eval/results.json">The evaluation has not been run.</Missing>
      )}
      <Prepared />
      {reference && <SecondPrice r={reference} />}
      {etherfuse && <Example e={etherfuse} />}
      {fixed && <FixedV21 e={fixed} />}
      <ShadowLog />
    </>
  );
}

const monthsPer = (g: Group) => (g.asset_months / g.freezes_without_known_incident).toFixed(1);

function FalseAlarms({ r }: { r: Results }) {
  const good = r.pool_assets,
    bad = r.other_assets;
  const unfit = r.assets.filter((a) => a.suitability === "not fit").length;
  const known = r.freezes.filter((f) => f.known_incident).length;
  const pool = r.assets.filter((a) => a.pool_asset);
  const { first_ts, last_ts } = r.holdout;
  const x = (ts: number) => (100 * (ts - first_ts)) / (last_ts - first_ts);
  const tone = (f: FreezeRow) => (f.known_incident ? "held" : f.label === "reverted" ? "lost" : "late");
  return (
    <Section
      id="alarms"
      title="False alarms on unseen prices"
      note={
        <>
          <p>
            {int(r.holdout.rounds)} price updates, {date(first_ts)} to {date(last_ts)}.
          </p>
          <p>
            {handChecked(good)
              ? "We checked the stops on the pool's assets by hand. The others were not checked, so there every stop counts as false."
              : "Unless an attack is known, a stop counts as false here, even when the price was plainly wrong."}
          </p>
        </>
      }
    >
      <div className="pair">
        <div>
          {handChecked(good) ? (
            <>
              <p className="big">{good.freezes}</p>
              <p>
                stops in ten months on {good.assets} of the YieldBlox pool's assets: {HAND_CHECK}.
              </p>
            </>
          ) : (
            <>
              <p className="big">{good.freezes_without_known_incident}</p>
              <p>stops without a known attack on {good.assets} of the YieldBlox pool's assets.</p>
            </>
          )}
          <p>
            Counting all {good.freezes_without_known_incident} stops without a known attack, wrong prices included, that
            is one per asset about every {monthsPer(good)} months.
          </p>
        </div>
        <div>
          <p className="big">{bad.freezes_without_known_incident}</p>
          <p>
            false alarms on the {bad.assets} other assets of the same feed. That is one per asset about every{" "}
            {monthsPer(bad)} months, too many to use. {unfit} of all {r.assets.length} assets are not fit for this rule.
          </p>
        </div>
      </div>
      <h3>Every stop on the pool's assets</h3>
      <Key
        items={[
          ["held", `Known attack (${known})`],
          ["lost", "Price came back within a day"],
          ["late", "Price stayed away longer"],
        ]}
      />
      <div className="dots">
        {pool.map((a) => (
          <div key={a.asset} className="dot-row">
            <span>{a.asset}</span>
            <div>
              {r.freezes
                .filter((f) => f.asset === a.asset)
                .map((f) => (
                  <i
                    key={f.ledger}
                    className={`fill-${tone(f)}`}
                    style={{ left: `${x(f.ts)}%` }}
                    title={`${dateTime(f.ts)}: ${price(f.price)} against ${price(f.median)}, ${pct(f.dev_bps)} apart`}
                  />
                ))}
            </div>
          </div>
        ))}
        <div className="dot-row axis">
          <span />
          <div>
            <b>{date(first_ts)}</b>
            <b>{date(last_ts)}</b>
          </div>
        </div>
      </div>
      <FreezeTable label="Stops, the pool's assets" rows={r.freezes.filter((f) => f.pool_asset)} />
      <details>
        <summary>All {bad.freezes} stops on the other assets</summary>
        <FreezeTable label="Stops, other assets" rows={r.freezes.filter((f) => !f.pool_asset)} />
      </details>
      <details>
        <summary>Which assets the rule suits</summary>
        <p>
          An asset is fit when the rule stops it at most once a quarter and every stop was brief. "Second price needed"
          means the rule should only act when an independent price agrees that something is wrong.
        </p>
        <Table label="Suitability by asset">
          <thead>
            <tr>
              <th>Asset</th>
              <th>Verdict</th>
              <th>Stops</th>
              <th>Hours stopped</th>
              <th>Time it couldn't judge</th>
            </tr>
          </thead>
          <tbody>
            {r.assets.map((a) => (
              <tr key={a.asset}>
                <td>
                  {assetName(a.asset)}
                  {a.pool_asset && <small> (pool)</small>}
                </td>
                <td>
                  {{ fit: "Fit", "not fit": "Not fit", "only with require_ref": "Second price needed" }[
                    a.suitability
                  ] ?? a.suitability}
                </td>
                <td>{a.freezes}</td>
                <td>{int(a.frozen_hours)}</td>
                <td>{a.blind_pct.toFixed(1)}%</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </details>
    </Section>
  );
}
const assetName = (a: string) => (a.length > 20 ? short(a) : a);

const FreezeTable = ({ label, rows }: { label: string; rows: FreezeRow[] }) => (
  <Table stack label={label}>
    <thead>
      <tr>
        <th>Asset</th>
        <th>Date (UTC)</th>
        <th>Price</th>
        <th>Normal</th>
        <th>Apart</th>
        <th>Lasted</th>
        <th>Blend's own check</th>
      </tr>
    </thead>
    <tbody>
      {[...rows]
        .sort((a, b) => a.ts - b.ts)
        .map((f) => (
          <tr key={f.asset + f.ledger}>
            <td className="lead">
              {assetName(f.asset)}
              {f.known_incident && <small> (the attack)</small>}
            </td>
            <td data-l="Date (UTC)" className="nowrap">
              {dateTime(f.ts)}
            </td>
            <td data-l="Price">{price(f.price)}</td>
            <td data-l="Normal">{price(f.median)}</td>
            <td data-l="Apart">{pct(f.dev_bps)}</td>
            <td data-l="Lasted" className="nowrap">
              {f.open_secs === null ? "Waits for the DAO" : duration(f.open_secs)}
            </td>
            <td data-l="Blend's own check">
              {f.blend_rule_on_this_round === "accepted" ? "Let it through" : "Refused it"}
            </td>
          </tr>
        ))}
    </tbody>
  </Table>
);

const PLAIN: Record<string, string> = {
  "single spike": "One bad price",
  "double print": "The same bad price twice, as in February",
  "long poison, 4 h": "A bad price held for 4 hours",
  "oscillation, every other round": "Bad and good prices in turn",
  "ramp over 30 min": "Pushed up over 30 minutes",
  "ramp over 4 h": "Pushed up over 4 hours",
  "ramp over 24 h": "Pushed up over a day",
  "staircase, 5% every 15 min": "Steps of 5% every 15 minutes",
  "staircase, 7% every 55 min": "Steps of 7% every 55 minutes",
  "silent 20 min, then jump": "20 minutes of silence, then a jump",
  "silent 100 min, then jump": "100 minutes of silence, then a jump",
  "low spike, two rounds": "Two bad prices far too low",
};

function Attacks({ r }: { r: Results }) {
  const sizes = [...new Set(r.attacks.matrix.map((m) => m.multiple))];
  const [size, setSize] = useState(sizes[0]);
  const rows = r.attacks.matrix.filter((m) => m.multiple === size);
  const share = (n: number, of: number) =>
    `${n > 0 && n / of < 0.01 ? "<1" : n < of && n / of > 0.99 ? ">99" : Math.round((100 * n) / of)}%`;
  const failed = rows.filter((m) => m.missed + m.tripped_later > m.runs / 2).length;
  return (
    <Section
      id="attacks"
      title="Attacks it was not tuned on"
      note={
        <>
          <p>
            {rows.length} made-up attack shapes, each laid over real prices at up to{" "}
            {Math.max(...rows.map((m) => m.runs))} different moments.
          </p>
          <p>
            A price counts as harmful once it is {Math.round((r.attacks.harmful_multiple - 1) * 100)}% off, because
            borrowing against it and walking away then pays.
          </p>
          <p>
            "In time" means the rule reacts no later than the first harmful price. Whether the stop then lands before a
            loan is{" "}
            <a
              href="#/evidence/prepared"
              onClick={(e) => {
                e.preventDefault();
                document.getElementById("prepared")?.scrollIntoView();
              }}
            >
              a separate race
            </a>
            .
          </p>
        </>
      }
    >
      <fieldset className="choice inline">
        <legend>Price pushed to</legend>
        {sizes.map((m) => (
          <label key={m}>
            <input type="radio" name="size" checked={m === size} onChange={() => setSize(m)} />
            {m}× normal
          </label>
        ))}
      </fieldset>
      <p aria-live="polite">
        {failed === 0
          ? "At this size the rule reacts in time in most runs of every shape."
          : `At this size the rule fails on ${failed} of ${rows.length} shapes: most runs are missed or caught too late.`}
      </p>
      <Key
        items={[
          ["held", "Reacted in time"],
          ["late", "Reacted too late"],
          ["lost", "Missed"],
        ]}
      />
      <Table stack label="Attack results">
        <thead>
          <tr>
            <th>Attack</th>
            <th className="bar-col">Firebreak's rule</th>
            <th>In time</th>
            <th>Harmful price reaches the pool: Blend's check alone</th>
            <th>Blend's check plus Firebreak</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => {
            const inTime = m.tripped_before_harmful + m.tripped_in_first_harmful_round;
            return (
              <tr key={m.shape}>
                <td className="lead">{PLAIN[m.shape] ?? m.shape}</td>
                <td className="bar-col">
                  <Split
                    label={m.shape}
                    parts={[
                      { name: "Reacted in time", value: inTime, tone: "held" },
                      { name: "Reacted too late", value: m.tripped_later, tone: "late" },
                      { name: "Missed", value: m.missed, tone: "lost" },
                    ]}
                  />
                </td>
                <td data-l="Reacted in time">{share(inTime, m.runs)}</td>
                <td data-l="Gets past Blend's check">{share(m.blend_rule_let_through, m.runs)}</td>
                <td data-l="Gets past both">{share(m.blend_rule_plus_firebreak_let_through, m.runs)}</td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      <h3>Compared with the check Blend pools already have</h3>
      <p>
        YieldBlox's price adapter compares each price with the one just before it. That stops a single bad price, so
        Firebreak adds nothing there. It fails when the bad price repeats, because the second one matches the first.
        That is how the February attack got through.
      </p>
      <p>
        On the pool's own assets since {date(r.holdout.first_ts)}, that check refused{" "}
        {count(r.pool_assets.blend_rounds_refused_for_deviation, "price jump")} and accepted{" "}
        {count(r.pool_assets.blend_accepted_abnormal_prices, "price")} our rule calls abnormal. "Abnormal" is our own
        yardstick here, so this shows where the two disagree. It doesn't prove which one is right.
      </p>
    </Section>
  );
}

function SecondPrice({ r }: { r: Reference }) {
  const { matrix, assets } = r.attacks;
  const runs = matrix.reduce((n, m) => n + m.runs, 0);
  const inTime = (k: "no_reference" | "reference_added") =>
    `${((100 * matrix.reduce((n, m) => n + m[k].on_time, 0)) / runs).toFixed(1)}%`;
  const still = [
    ...new Set(matrix.filter((m) => m.reference_added.on_time < m.runs / 2).map((m) => PLAIN[m.shape] ?? m.shape)),
  ];
  const blind = r.holdout.filter((h) => !h.rounds_with_a_fresh_reference_pct);
  const lost = blind.reduce((n, h) => n + h.no_reference.bad_prints_caught - h.require_ref.bad_prints_caught, 0);
  const attack = r.ustry_incident_with_redstone.freezes[0];
  return (
    <Section
      id="second-price"
      title="Later experiment: a second price"
      note={
        <>
          <p>
            We designed this after seeing the results above, so it is not a blind test like they are. The thresholds
            didn't change, with one exception.
          </p>
          <p>
            From <code>eval/results-with-reference.json</code>
          </p>
        </>
      }
    >
      <p>
        Here the rule can also read an independent price for the same asset. In our data only {assets.join(" and ")}{" "}
        have one. On those two, the share of attacks where the rule reacted in time rose from {inTime("no_reference")}{" "}
        to {inTime("reference_added")} of {int(runs)} runs.
        {still.length > 0 && <> It still fails on: {still.join("; ").toLowerCase()}.</>}
      </p>
      <p>
        One limit is not the frozen one. How far the second price may be from the feed's normal price is{" "}
        {pct(r.ref_max_dev_bps)} here, not {pct(750)}. A security review found it must be a little below the band a
        price has to return to, or one step down could keep an honest pool stopped. The contract now refuses {pct(750)}{" "}
        with a band of {pct(750)}. We didn't tune it on these results, but we chose it after seeing the results at{" "}
        {pct(750)}.
      </p>
      <DaoCost r={r} />
      <p>
        The rule can also be told to act only when the second price disagrees with the feed. That changes the stops on
        real prices:
      </p>
      <Table stack label="Stops with and without a second price">
        <thead>
          <tr>
            <th>Asset</th>
            <th>Second price</th>
            <th>Stops before</th>
            <th>Stops when it must disagree</th>
            <th>Bad prices caught, before and after</th>
          </tr>
        </thead>
        <tbody>
          {r.holdout.map((h) => (
            <tr key={h.asset}>
              <td className="lead">{h.asset}</td>
              <td data-l="Second price">
                {h.rounds_with_a_fresh_reference_pct
                  ? `${h.rounds_with_a_fresh_reference_pct.toFixed(1)}% of the time`
                  : "None"}
              </td>
              <td data-l="Stops before">{h.no_reference.freezes}</td>
              <td data-l="When it must disagree">{h.require_ref.freezes}</td>
              <td data-l="Bad prices caught">
                {h.bad_prints_in_holdout
                  ? `${h.no_reference.bad_prints_caught}, then ${h.require_ref.bad_prints_caught} of ${h.bad_prints_in_holdout}`
                  : "There were none"}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      {lost > 0 && (
        <p>
          <strong>Without a second price, that setting switches the rule off.</strong> It would have missed{" "}
          {count(lost, "bad price")} the rule caught before, on{" "}
          {blind
            .filter((h) => h.bad_prints_in_holdout)
            .map((h) => h.asset)
            .join(", ")}
          .
        </p>
      )}
      {attack && (
        <p>
          In February there was a second price for USTRY on Stellar, written by RedStone 15 hours before the attack.
          With this setting the rule still reacts, at {dateTime(attack.ts)} UTC, but only if it accepts a price that
          old. With 13 hours, the limit we suggest for USTRY, it misses the attack. So we don't suggest this setting
          there. Firebreak could not have read that price then anyway, because RedStone's contract works in another way.
        </p>
      )}
    </Section>
  );
}

/** XLM is the only reserve with a reference and false alarms: count those that only the DAO could end. */
function DaoCost({ r }: { r: Reference }) {
  const xlm = (h: Reference["holdout"]) => h.find((a) => a.asset === "XLM");
  const alarms =
    xlm(r.at_ref_max_dev_bps_750.holdout)
      ?.no_reference.list.filter((f) => !f.known_bad_print)
      .map((f) => f.ledger) ?? [];
  const waits = (h: Reference["holdout"]) =>
    alarms.filter((l) => xlm(h)?.reference_added.tripping_rounds_that_need_the_dao?.includes(l)).length;
  if (!alarms.length) return null;
  return (
    <p>
      <strong>The cost: some stops wait for the DAO.</strong> When the only second price disagrees with the feed's
      normal price at the moment of the stop, the contract can't tell which is right, so only the pool's owners (the
      DAO) can reopen it. With the second price added but not required, {waits(r.holdout)} of the {alarms.length} XLM
      false alarms would have waited for the DAO, against {waits(r.at_ref_max_dev_bps_750.holdout)} of {alarms.length}{" "}
      at {pct(750)}. How long a DAO takes is unknown, so these stops have no length.
    </p>
  );
}

function Example({ e }: { e: PoolExample }) {
  const rows = e.feeds_the_pool_reads.flatMap(({ reserve, results: { holdout: h } }) => [
    { name: h.same_policy_without_the_reference ? `${reserve}, second price required` : reserve, run: h.policy },
    ...(h.same_policy_without_the_reference
      ? [{ name: `${reserve}, no second price`, run: h.same_policy_without_the_reference }]
      : []),
  ]);
  const of = (reserve: string) => e.feeds_the_pool_reads.find((f) => f.reserve === reserve)?.results.holdout;
  const { first_ts, last_ts } = e.feeds_the_pool_reads[0].results.holdout;
  const tesouro = of("TESOURO")?.policy,
    xlm = of("XLM"),
    late = tesouro?.feeds_more_than_max_dev_bps_apart.list[0];
  return (
    <Section
      id="example"
      title="Example policies for Etherfuse's pool"
      note={
        <>
          {e.label.map((l) => (
            <p key={l}>
              <strong>{l}</strong>
            </p>
          ))}
          <p>
            Prices from {date(first_ts)} to {date(last_ts)}. From <code>eval/etherfuse-example.json</code>
          </p>
        </>
      }
    >
      <p>
        <strong>This is weak evidence.</strong> Etherfuse's pool does not read the price feed that carried the bad USTRY
        price on 22 February. On the feeds it does read, there was no sudden wrong price in ten months for Firebreak to
        catch.
      </p>
      {tesouro && late && (
        <p>
          Firebreak would have stopped the pool {tesouro.freezes === 1 ? "once" : `${tesouro.freezes} times`}, for{" "}
          {tesouro.frozen_hours} hours: a false alarm on TESOURO. It also missed something. The TESOURO price stayed up
          to {pct(late.largest_gap_bps)} too high for {late.rounds} updates, and Firebreak did not react, because a
          price that stands still looks normal to it.
        </p>
      )}
      {xlm?.same_policy_without_the_reference && (
        <p>
          XLM would have had {count(xlm.same_policy_without_the_reference.false_alarms, "false alarm")} without a second
          price, and {xlm.policy.false_alarms || "none"} when a second price had to disagree first. No wrong XLM price
          occurred, so this can't show what that setting would miss.
        </p>
      )}
      <Table stack label="Example results by reserve">
        <thead>
          <tr>
            <th>Reserve</th>
            <th>Stops</th>
            <th>Sudden wrong prices caught</th>
            <th>False alarms</th>
            <th>Hours stopped</th>
            <th>Furthest from recent prices</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ name, run }) => (
            <tr key={name}>
              <td className="lead">{name}</td>
              <td data-l="Stops">{run.freezes}</td>
              <td data-l="Sudden wrong prices caught">{run.bad_prints_caught || "None occurred"}</td>
              <td data-l="False alarms">{run.false_alarms}</td>
              <td data-l="Hours stopped">{run.frozen_hours}</td>
              <td data-l="Furthest away">{(run.largest_distance_from_median.bps / 100).toFixed(2)}%</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="muted">
        These policies were never put on-chain. The pool is frozen by its own admin, and this example does not say it
        can reopen. The full write-up is in <code>eval/etherfuse-example.md</code>.
      </p>
    </Section>
  );
}

function ShadowLog() {
  return (
    <Section
      id="shadow"
      title="Watching mainnet now"
      note={
        <p>
          From <code>eval/live-shadow.jsonl</code>, as it was when this site was built.
        </p>
      }
    >
      {!shadow ? (
        <Missing file="eval/live-shadow.jsonl">The live log has not been started.</Missing>
      ) : (
        <>
          <p>
            A recorder runs the fixed rule on every new price from Reflector's mainnet feed. These prices did not exist
            when the thresholds were chosen. It only reads: no pool is connected.
          </p>
          <dl className="facts">
            <dt>{int(shadow.judged_live)}</dt>
            <dd>
              price updates judged as they arrived
              {shadow.first_live_ts && `, since ${dateTime(shadow.first_live_ts)} UTC`}. That makes{" "}
              {int(shadow.judgements)} single checks.
            </dd>
            <dt>{int(shadow.trips.length)}</dt>
            <dd>{shadow.trips.length === 1 ? "stop" : "stops"} it would have asked for.</dd>
            <dt>{int(shadow.missing_rounds)}</dt>
            <dd>
              {shadow.missing_rounds === 1 ? "update" : "updates"} missing from the log since {date(shadow.first_ts)}.
            </dd>
          </dl>
          {shadow.judged_live < 288 && (
            <p>
              <strong>Too little to conclude anything.</strong> This is about {duration(shadow.judged_live * 300)} of
              watching. The {int(shadow.backfilled)} older updates in the log were fetched afterwards, so we don't count
              them.
            </p>
          )}
          {shadow.trips.length > 0 && (
            <Table label="Stops in the live log">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Date (UTC)</th>
                  <th>Ledger</th>
                  <th>Apart</th>
                </tr>
              </thead>
              <tbody>
                {shadow.trips.map((t) => (
                  <tr key={t.asset + t.ts}>
                    <td className="mono">{short(t.asset)}</td>
                    <td>{dateTime(t.ts)}</td>
                    <td>{int(t.ledger)}</td>
                    <td>{t.dev_bps === undefined ? "" : pct(t.dev_bps)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </>
      )}
    </Section>
  );
}
