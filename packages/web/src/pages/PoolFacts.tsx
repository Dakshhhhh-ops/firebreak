import { Fragment } from "react";
import type { Jump, Locks } from "../../../census/src/lock";
import type { PoolRow } from "../../../census/src/pool";
import type { PriceSource } from "../../../census/src/prices";
import { STATUS } from "../lib/data";
import { dateTime, duration, int, price, usdShort } from "../lib/format";
import { compare } from "../lib/gaps";
import { OWNER_RECORD } from "../lib/owner-record";
import { reserveName } from "../lib/policies";
import { Section, Table, Tx } from "../ui";

const nameOf = (p: PoolRow, asset: string) => reserveName(p.reserves.find((r) => r.asset === asset)?.symbol ?? null);

/** The price the pool works with, next to the feed behind it and a second source. */
export function PriceNow({ row: p, prices }: { row: PoolRow; prices: PriceSource[] }) {
  const rows = prices.filter((x) => x.kind === "feed");
  if (!rows.length) return null;
  const cell = (n: number | null | undefined) => (n == null ? "None" : price(n));
  return (
    <>
      <h3>The price it gets right now</h3>
      <Table stack label="The pool's price next to its feed and a second source">
        <thead>
          <tr>
            <th>Asset</th>
            <th>The pool gets</th>
            <th>Newest on the feed</th>
            <th>Second source</th>
            <th>Do they agree?</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((x) => {
            const pool = p.reserves.find((r) => r.asset === x.asset)?.price ?? null,
              c = compare(pool, x);
            return (
              <tr key={x.asset}>
                <td className="lead">{nameOf(p, x.asset)}</td>
                <td data-l="The pool gets">{cell(pool)}</td>
                <td data-l="Newest on the feed">{cell(x.price)}</td>
                <td data-l="Second source">{cell(x.second?.price)}</td>
                <td data-l="Do they agree?">{c.flag ? <strong className="flag">{c.text}</strong> : c.text}</td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      <p className="muted">
        The second source is Reflector's other feed: trades on the Stellar exchange, or prices from outside exchanges.
        The first is in USDC and the second in US dollars, so a small difference is normal. The reads are a few seconds
        apart.
      </p>
    </>
  );
}

/** Why the status is the switch that matters, and what a wrong price would allow. */
export function StopFacts({ row: p, locks, jumps }: { row: PoolRow; locks: Locks; jumps: Jump[] }) {
  const statusOnly = !!p.contract?.is_status_admin;
  if (!locks.oracle_fixed) return null;
  return (
    <Section
      id="stop"
      title={
        statusOnly ? "Why this pool can only be stopped by its status" : "What can be changed if a price goes wrong"
      }
      note={
        <p>
          From Blend's code (<code>pool/src/pool/config.rs</code>) and this pool on mainnet. It runs exactly that code.
        </p>
      }
    >
      <ul className="plain">
        <li>
          <strong>The price source is fixed.</strong> Blend sets it when a pool is created, and no function changes it
          afterwards. Not even the admin can point the pool at another one.
        </li>
        {locks.adapter_add_only ? (
          <li>
            <strong>The contract in between is fixed too.</strong> The one that passes prices to this pool can add new
            assets. It has no function to edit or remove one that is there.
          </li>
        ) : (
          <li>We didn't check whether the contract that passes prices to this pool can be changed.</li>
        )}
        {statusOnly ? (
          <li>
            <strong>The admin can only set the status.</strong> This pool's admin is a contract without any other power
            over the pool. It can't change the loan rules or switch off one asset.
          </li>
        ) : p.install_route === "none" ? (
          <li>
            <strong>Nobody can act as the admin.</strong> Only Blend's own rule about the pool's insurance fund can
            still change the status.
          </li>
        ) : (
          <li>
            <strong>The status works at once.</strong> The admin can also change an asset's loan rules, but on an opened
            pool that waits a week.
          </li>
        )}
      </ul>
      {jumps.length > 0 && (
        <>
          <h3>How wrong a price has to be</h3>
          <p>
            From these prices on, a loan is worth more than what was pledged for it. Someone could borrow, walk away and
            come out ahead.
            {p.status !== null &&
              p.status > 1 &&
              " Borrowing is off in this pool now, so nobody can take such a loan today."}
          </p>
          <Table stack label="How wrong each price has to be before borrowing and walking away pays">
            <thead>
              <tr>
                <th>Wrong price</th>
                <th>Pays from</th>
                <th>Would the pool take it in one step?</th>
                <th>What they would borrow</th>
                <th>In the pool now</th>
              </tr>
            </thead>
            <tbody>
              {jumps.map((j) => {
                const b = p.reserves.find((r) => r.asset === j.borrow)!;
                return (
                  <tr key={j.asset + j.way}>
                    <td className="lead">
                      {nameOf(p, j.asset)} too {j.way}
                    </td>
                    <td data-l="Pays from">{j.multiple.toFixed(2)} times the real price</td>
                    <td data-l="In one step?">
                      {j.one_step === null ? "Not known" : j.one_step ? "Yes" : "No, it would refuse the first one"}
                    </td>
                    <td data-l="They would borrow">{nameOf(p, j.borrow)}</td>
                    <td data-l="In the pool now">
                      <div>
                        {int(b.held!)} {nameOf(p, j.borrow)}{" "}
                        <small>{b.price === null ? "not priced" : usdShort(b.held! * b.price)}</small>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <p>
            <strong>Read these as upper limits.</strong> The amounts are all the pool holds, and Blend's limits can make
            less of it borrowable. The borrower must first pledge real collateral. Fees and the loss from selling large
            amounts are left out. This says nothing about how hard or costly it is to make a feed wrong.
          </p>
          <p className="muted">
            "In one step" is the pool's own check, which compares a price with the one just before it. A larger wrong
            price that is published twice gets past that check.
          </p>
        </>
      )}
    </Section>
  );
}

/** Two recorded status changes, and what had stopped the pool before each. Why they did it is not in the record. */
export function OwnerCalls() {
  const { calls, read_on } = OWNER_RECORD;
  return (
    <Section
      id="byhand"
      title="The owners set this pool's status by hand"
      note={<p>Read on the public ledger on {read_on}.</p>}
    >
      <p>
        The account that owns this pool's admin contract has set the pool's status itself, with 4 of its 7 keys each
        time. So the keys were in use as late as {dateTime(Date.parse(calls.at(-1)!.at) / 1000).split(",")[0]}.
      </p>
      <Table stack label="Status changes by the owners">
        <thead>
          <tr>
            <th>Time (UTC)</th>
            <th>Ledger</th>
            <th>Set to</th>
            <th>Signatures</th>
            <th>Transaction</th>
          </tr>
        </thead>
        <tbody>
          {calls.map((c) => (
            <tr key={c.hash}>
              <td className="lead">{dateTime(Date.parse(c.at) / 1000)}</td>
              <td data-l="Ledger">{int(c.ledger)}</td>
              <td data-l="Set to">
                {c.status}, {STATUS[c.status][0].toLowerCase()}
              </td>
              <td data-l="Signatures">{c.signatures}</td>
              <td data-l="Transaction">
                <Tx hash={c.hash} net="public" />
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      <p>
        Both calls opened the pool again. Blend has a rule of its own that looks at the pool's insurance fund, not at
        prices, and it had stopped new loans each time:{" "}
        {calls.map((c, i) => (
          <Fragment key={c.after.hash}>
            {i > 0 && " and "}
            {duration((Date.parse(c.at) - Date.parse(c.after.at)) / 1000)} earlier (
            <Tx hash={c.after.hash} net="public" />)
          </Fragment>
        ))}
        . We don't know why anyone made these calls.
      </p>
    </Section>
  );
}

/** The two stops a policy can ask for, and which one the file uses. */
export const Level = ({ level }: { level: 2 | 4 }) => (
  <Section
    id="level"
    title="Which stop the policy asks for"
    note={
      <p>
        From Blend's rules, <code>pool/src/pool/status.rs</code>.
      </p>
    }
  >
    <p>
      Firebreak can stop a pool at two levels. Level 2 stops new borrowing. Level 4 also stops new deposits and new
      collateral. Withdrawing and repaying work in both.
    </p>
    <p>
      They differ in who can end them. Blend's own rule can end level 2 when most of those who insure the pool queue to
      leave. Only the admin can end level 4.
    </p>
    <p>
      <strong>The policy file for this pool uses level {level}.</strong>{" "}
      {level === 4
        ? "Level 4 costs something: during a stop nobody can deposit or add collateral, and a false alarm costs the same. Repaying is then a borrower's only way to avoid being liquidated."
        : "Level 4 is the stricter choice, and the owners can pick it. During a stop nobody could then deposit or add collateral."}
    </p>
  </Section>
);

export const Alerts = () => (
  <Section id="alerts" title="Get warned" note={<p>For people who lend in this pool. It needs nobody's permission.</p>}>
    <p>
      You can get a message on Discord, on Telegram or at your own webhook when a price this pool uses looks wrong. It
      is free. You run a small program on your own computer, and it only works while it runs.
    </p>
    <p>
      <strong>It only warns you.</strong> It moves no money and stops nothing, and it is not fast enough to outrun an
      attacker. No message doesn't mean that all is well.
    </p>
    <p>
      <a href="https://github.com/Dakshhhhh-ops/firebreak/blob/main/docs/ALERTS.md" target="_blank" rel="noreferrer">
        Set it up
      </a>
    </p>
  </Section>
);
