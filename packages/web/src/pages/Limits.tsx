import incidentJson from "../generated/incident.json";
import type { Incident } from "../lib/data";
import { oneOnOne } from "../lib/race";
import { Section } from "../ui";

const incident = incidentJson as Incident | null;

// Plain-word versions of docs/SPEC.md sections 4 and 3.4, and of the limits in docs/handoff/contracts.md.
const LIMITS: [string, string][] = [
  ["Alone, it doesn't reliably beat a prepared attacker.", `Somebody has to send the trigger, and it has to land before the loan. If both arrive in the same ledger, Stellar shuffles them and either can be first.${oneOnOne ? ` In our test with one trigger against one attack, ${oneOnOne}.` : ""} Use it together with a price check inside the pool: that check holds for one round, and Firebreak uses that round to stop borrowing. Nothing here helps if the loan lands in the same ledger as the bad price, or before it.`],
  ["It does not reopen a frozen pool.", "If the owners or Blend froze a pool, Firebreak leaves it frozen. Reopening it stays the owners' decision, and Blend's own rules can refuse: a pool can't go back to Active while its backstop (its insurance fund) is too small or too much of it is waiting to leave. The only stop Firebreak can lift is one it made itself."],
  ["Someone can cause a false stop cheaply.", `On a market with little trading, one small trade can move the price. ${incident ? `The bad trade in February cost ${incident.cost_usdc.toFixed(2)} USDC, and the same` : "The same"} trick can stop a healthy pool. Users then can't open new loans until prices recover; withdrawing and repaying still work. Asking for a second, independent price before stopping makes this harder, where such a price exists.`],
  ["Slow manipulation gets through.", "The rule compares a price with recent prices. If someone moves it a little at a time over hours, the recent prices move too and nothing looks unusual."],
  ["A feed that has been wrong for long enough looks normal.", "Once more than half of the recent prices are bad, the bad price is the normal one. Only an independent second price catches this."],
  ["Liquidations continue.", "When a loan's collateral looks too small, others can buy it at a discount. Both stops leave that running, at the pool's own price. If someone pushes a price down, Firebreak can't stop borrowers from being liquidated. Blend has no setting that does. And while new loans are stopped, borrowers can't cancel a liquidation of their own loan, not even after the price is right again."],
  ["Withdrawals continue.", "They stay open at both levels, also at a wrong price. Someone who already has a loan can take good collateral out while a wrong price makes the rest look like enough. Stopping new loans in time doesn't prevent that. Large lenders can leave, and then too little may be left for others to borrow or withdraw."],
  ["A real crash also trips it.", "A price that drops and stays down looks like a bad price at first. The pool stays stopped until the price returns to its old level or the owners reopen it."],
  ["Fresh prices aren't always new trades.", "One small trade can set the price of a whole round. After a bad trade in a quiet market, the pool stays stopped until someone trades at a normal price again. Until late February 2026 the feed also repeated the last price when nobody traded."],
  ["Some pools can't use it.", "If a pool's admin key is gone for good, nobody can give Firebreak control of its status. FixedV2 is such a pool. A pool run by a contract depends on that contract. FixedV2.1's admin contract can't hand the pool over, but its owner could hand over the contract instead."],
  ["A small step down can stop an honest pool until the DAO acts.", "Without a second price, someone can push the price down by about 7%, hold it there for about 55 minutes until the recent prices follow, and let it come back. The honest price then looks abnormal and the pool stops, measured from the low price, so it never counts as recovered. Only the owners (the DAO) can reopen it. This can be done on purpose, and cheaply on a market with little trading. In 13 months of data it never happened on one of the pool's assets."],
  ["Backstop depositors can lift the default stop once.", "Blend reopens a pool when 75% of its backstop (the insurance deposits) is queued to leave and then unqueued. One party can do this alone, and needs less if others have already queued: in our test 46% was enough with 29% queued. It works once per incident. The pool stays open until someone triggers again, which then stops it at the stricter level that depositors can't lift. A loan taken in between has happened. Owners who want to rule this out can choose the stricter level. That has a cost: nobody can add collateral during a stop."],
  ["One bad price every sixth update keeps a pool stopped.", "Recovery needs six normal prices in a row, so a bad price slipped in every sixth update keeps the stop going for as long as it continues."],
  ["After the owners close an incident, the default stop isn't kept.", "Once the owners close it, nothing stops the pool again unless the evidence trips again, and depositors can lift it as above. Owners who want it to last should set the stricter status first and close the incident after."],
  ["Use three or more second prices.", "With only one, a single disagreement leaves the pool waiting for the owners. One bad second price that keeps publishing also blocks recovery."],
  ["Nobody has audited it, and it runs on testnet only.", "On a Blend pool, Firebreak's guardian contract becomes the admin. A bug in it would be a bug in the pool's admin. Shadow mode needs no authority at all, so start there."],
];

const CANT: [string, string][] = [
  ["Move or hold funds", "It has no function that transfers tokens."],
  ["Change loan rules", "Collateral settings change only with the owners' authorisation."],
  ["Hand the pool to someone else", "Only the owners can return or move the admin role."],
  ["Lock in deposits", "At the default level, withdrawing and repaying keep working. The stricter level the owners can choose also stops new deposits."],
  ["Overrule the owners", "They can change the policy or remove Firebreak whenever they like, and reopen the pool. While the price still looks wrong, anyone can freeze it again right after they reopen it, so they switch Firebreak off for the pool first."],
  ["Be upgraded", "None of the contracts has an upgrade function. The code you read is the code that runs."],
];

export const Limits = () => (
  <>
    <header className="page-head">
      <h1>What Firebreak doesn't protect you from</h1>
      <p className="lede">Read this before giving it any authority. These limits come from how the method works, and more engineering time won't remove most of them.</p>
    </header>
    <Section id="limits" title="Limits" note={<p>How often each one shows up in tests is on the <a href="#/evidence">evidence page</a>.</p>}>
      <dl className="limits">{LIMITS.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>
    </Section>
    <Section id="cant" title="What it can't do, even if every caller is hostile" note={<p>Tests check these against the real Blend contract: <code>cargo test -p firebreak-guardian -p firebreak-policy</code></p>}>
      <dl className="limits">{CANT.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>
    </Section>
  </>
);
