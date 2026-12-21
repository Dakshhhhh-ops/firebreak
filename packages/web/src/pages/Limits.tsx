import incidentJson from "../generated/incident.json";
import type { Incident } from "../lib/data";
import { Section } from "../ui";

const incident = incidentJson as Incident | null;

// Plain-word versions of docs/SPEC.md sections 4 and 3.4, and of the limits in docs/handoff/contracts.md.
const LIMITS: [string, string][] = [
  ["It reacts. It doesn't prevent.", "Somebody has to send the trigger, and it has to land before the borrow. If both arrive in the same ledger, the borrow may go first."],
  ["Someone can cause a false stop cheaply.", `On a market with little trading, one small trade can move the price. ${incident ? `The bad trade in February cost ${incident.cost_usdc.toFixed(2)} USDC, and the same` : "The same"} trick can stop a healthy pool. Users then can't open new loans until prices recover; withdrawing and repaying still work. Asking for a second, independent price before stopping makes this harder, where such a price exists.`],
  ["Slow manipulation gets through.", "The rule compares a price with recent prices. If someone moves it a little at a time over hours, the recent prices move too and nothing looks unusual."],
  ["A feed that has been wrong for long enough looks normal.", "Once more than half of the recent prices are bad, the bad price is the normal one. Only an independent second price catches this."],
  ["Liquidations continue.", "When a loan's collateral looks too small, others can buy it at a discount. The default stop leaves that running, at the pool's own price. If someone pushes a price down, Firebreak can't stop borrowers from being liquidated. Blend has no setting that does."],
  ["A real crash also trips it.", "A price that drops and stays down looks like a bad price at first. The pool stays stopped until the price returns to its old level or the owners reopen it."],
  ["Fresh prices aren't always new trades.", "A feed repeats the last price when nobody trades. After a bad trade in a quiet market, the bad price stays until someone trades again."],
  ["Some pools can't use it.", "If a pool's admin key is gone for good, nobody can hand the pool to Firebreak."],
  ["Nobody has audited it.", "On a Blend pool, Firebreak's guardian contract becomes the admin. A bug in it would be a bug in the pool's admin. Shadow mode needs no authority at all, so start there."],
];

const CANT: [string, string][] = [
  ["Move or hold funds", "It has no function that transfers tokens."],
  ["Change loan rules", "Collateral settings change only with the owners' authorisation."],
  ["Hand the pool to someone else", "Only the owners can return or move the admin role."],
  ["Lock in deposits", "At the default level, withdrawing and repaying keep working. The stricter level the owners can choose also stops new deposits."],
  ["Overrule the owners", "They can reopen the pool, change the policy or remove Firebreak whenever they like."],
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
