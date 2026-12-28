import { usd } from "../lib/format";
import type { Pool, RaceRound, TwinStep, Twins as Data } from "../lib/twins";
import { ContractLink, Key, Section, Split, Table, Tx } from "../ui";

const POOL = { control: "Without Firebreak", protected: "With Firebreak", both: "Both pools" };

/** Two test pools with the same money and the same bad price. Shown only when deployments/testnet.json has a complete record. */
export function Twins({ t }: { t: Data }) {
  const { control, protected: kept } = t.summary;
  const max = Math.max(control.lent_usd, kept.lent_usd);
  const honest = t.steps.filter((s) => s.part === "honest");
  return (
    <>
      <Section
        id="twins"
        title="Two pools, one attack"
        note={
          <>
            <p>
              Both pools are ours, on the test network. They run the same Blend code and read the same prices, which we
              made up.
            </p>
            <p>
              Without Firebreak: <ContractLink id={t.contracts.control_pool.id} />
              <br />
              With Firebreak: <ContractLink id={t.contracts.protected_pool.id} />
            </p>
          </>
        }
      >
        <p>
          The February attack, repeated in small with worthless test tokens, counted in February's dollars. The pool
          without Firebreak lent the attacker <strong>{usd(control.lent_usd)}</strong>. The pool with it lent{" "}
          <strong>{kept.lent_usd ? usd(kept.lent_usd) : "nothing"}</strong>.
          {kept.lent_usd >= control.lent_usd && " Firebreak did not help in this run."}
        </p>
        {max > 0 && (
          <div className="twin-bars">
            {(["control", "protected"] as Pool[]).map((p) => (
              <div key={p}>
                <span>{POOL[p]}</span>
                <Split
                  label={`${POOL[p]}, money the attacker asked for`}
                  parts={[
                    { name: "Lent", value: t.summary[p].lent_usd, tone: "lost" },
                    { name: "Refused", value: t.summary[p].refused_usd, tone: "held" },
                  ]}
                />
              </div>
            ))}
            <Key
              items={[
                ["lost", "Lent to the attacker"],
                ["held", "Refused"],
              ]}
            />
          </div>
        )}
        <p>
          Here the stop was pulled before the first loan, so this shows what it does when it is in time.{" "}
          <a href="#/evidence/prepared">A prepared attacker can be first</a>.
          {t.race && (
            <>
              {" "}
              Our bot raced one on these pools too,{" "}
              <a
                href="#/live"
                onClick={(e) => {
                  e.preventDefault();
                  document.getElementById("race")?.scrollIntoView();
                }}
              >
                shown below
              </a>
              .
            </>
          )}
        </p>
        <Steps label="The attack on both pools" steps={t.steps.filter((s) => s.part === "attack")} />
        {honest.length > 0 && (
          <details>
            <summary>An ordinary price move, for comparison</summary>
            <Steps label="The ordinary price move on both pools" steps={honest} />
          </details>
        )}
        <p className="muted">{t.scale}</p>
      </Section>
      {t.race && <Race rules={t.race.rules} rounds={t.race.rounds} />}
    </>
  );
}

const Steps = ({ label, steps }: { label: string; steps: TwinStep[] }) => (
  <Table stack label={label}>
    <thead>
      <tr>
        <th>Step</th>
        <th>Pool</th>
        <th>What happened</th>
        <th>Transaction</th>
      </tr>
    </thead>
    <tbody>
      {steps.map((s) => (
        <tr key={s.tx.hash}>
          <td className="lead">{s.step}</td>
          <td data-l="Pool">{POOL[s.pool]}</td>
          <td data-l="What happened">
            <div>
              <span className={`tag ${s.tx.ok ? "" : "rejected"}`}>{s.tx.ok ? "Went through" : "Rejected"}</span>
              {s.tx.error && <small> ({s.tx.error})</small>}
            </div>
          </td>
          <td data-l="Transaction">
            <Tx hash={s.tx.hash} />
          </td>
        </tr>
      ))}
    </tbody>
  </Table>
);

/** Counted from the rounds, so the headline can't differ from the table. */
function Race({ rules, rounds }: { rules: string; rounds: RaceRound[] }) {
  const lost = rounds.filter((r) => r.winner === "attacker");
  return (
    <Section id="race" title="Is the emergency stop fast enough?" note={<p>{rules}</p>}>
      <p>
        We let our bot race an attacker who doesn't wait. In {rounds.length} {rounds.length === 1 ? "round" : "rounds"}{" "}
        <strong>
          Firebreak was first {rounds.length - lost.length} {rounds.length - lost.length === 1 ? "time" : "times"} and
          the attacker {lost.length} {lost.length === 1 ? "time" : "times"}
        </strong>
        .
        {lost.length > 0 &&
          ` In the rounds the attacker won, the pool lent ${usd(lost.reduce((n, r) => n + r.lent_usd, 0))} in total. The stop only holds back loans that come after it.`}
      </p>
      <Table stack label="Every round of the race">
        <thead>
          <tr>
            <th>Round</th>
            <th>First</th>
            <th>Attacker's loans landed after</th>
            <th>Stop landed after</th>
            <th>Lent</th>
            <th>Transactions</th>
          </tr>
        </thead>
        <tbody>
          {rounds.map((r, i) => (
            <tr key={r.price.hash}>
              <td className="lead">
                <span className="phone">Round </span>
                {i + 1}
              </td>
              <td data-l="First">
                <strong>{r.winner === "attacker" ? "Attacker" : "Firebreak"}</strong>
              </td>
              <td data-l="Loans after">{r.borrow_seconds} s</td>
              <td data-l="Stop after">{r.trigger_seconds} s</td>
              <td data-l="Lent">{r.lent_usd ? usd(r.lent_usd) : "Nothing"}</td>
              <td data-l="Transactions">
                <div>
                  price <Tx hash={r.price.hash} />, loans <Tx hash={r.borrow.hash} />, stop <Tx hash={r.trigger.hash} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="muted">
        Seconds count from the ledger with the bad price. Ledgers close about every 5 seconds, so both can land in the
        same one, and then their order inside it decides. Stellar shuffles that order.{" "}
        <a href="#/evidence/prepared">A larger test is on the evidence page</a>.
      </p>
    </Section>
  );
}
