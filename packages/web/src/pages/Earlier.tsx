// What we built before the current lock. Off the start page and out of the menu, with all of its evidence.
import { REPO } from "../lib/numbers";
import { PageHead } from "../PageHead";

const SAYS: Record<string, string> = {
  stop: "What it did, step by step, and how often an attacker was faster.",
  live: "Our test pool with the stop. Set off the stop yourself.",
  replay: "February's attack, with a stop as early or as late as you like.",
  policy: "Try the stop's rule with other numbers.",
  evidence: "Its transactions, races and measurements.",
};
export function Earlier({ pages }: { pages: [key: string, name: string][] }) {
  return (
    <div className="run">
      <PageHead tool="earlier">
        <h1>Earlier versions</h1>
        <p className="lede">
          These came before the lock as it is now. Their tests and records stay public. Where another page shows them,
          it says so.
        </p>
      </PageHead>
      <section aria-labelledby="first-lock">
        <h2 id="first-lock">The earlier lock</h2>
        <p>
          It compared the newest price with the ones before it and with a second source. When both sources told the same
          lie, it paid. The current lock also counts at the worst of the last 20 prices.
        </p>
        <ul className="more">
          <li>
            <a href="#/door/first-lock">Its loans, and the count of attacks on it</a>
          </li>
          <li>
            <a href={`${REPO}/tree/attack-log`}>Every round of that count</a>{" "}
            <span>A program attacks it about every five minutes, with one false source.</span>
          </li>
          <li>
            <a href={`${REPO}/blob/main/docs/PROOF.md#the-lock`}>February's three loans, tried on it</a>
          </li>
        </ul>
      </section>
      <section aria-labelledby="first-try">
        <h2 id="first-try">The emergency stop</h2>
        <p>
          Our first try. Anybody can ask it to check the price, and after a bad one it stops new loans for everybody.
          That is a race, and the attacker can win it.
        </p>
        <ul className="more">
          {pages.map(([key, name]) => (
            <li key={key}>
              <a href={`#/${key}`}>{name}</a> <span>{SAYS[key]}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
