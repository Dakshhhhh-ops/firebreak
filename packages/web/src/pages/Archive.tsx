// Every page that isn't in the menu, with one line each. scripts/theme-test.mjs fails if a page is missing here.
import { PageHead } from "../PageHead";

export const GROUPS: [title: string, pages: [key: string, says: string][]][] = [
  [
    "The lock for lending pools",
    [
      ["story", "February's attack, how the lock works, and where it loses."],
      ["plan", "Pick the settings of a new pool, and see what a thief gets when its price source lies. Simulated."],
      ["open", "Open a pool of your own with the current lock, on the test network, and try to rob it."],
      ["rob", "One false price, two test pools. Only one has the current lock."],
      ["copy", "A real pool, copied into your browser. Fake a price there."],
      ["door", "How the lock works, step by step."],
      ["check", "See if the lock would fit an open pool, or which pools hold your money."],
      ["watch", "What lock v3's rule would have said each round, on real mainnet data, read-only."],
      [
        "alarm",
        "Lender alarm: a warning when the rule would refuse your pool's price, on real mainnet data, read-only.",
      ],
    ],
  ],
  [
    "The check for any contract",
    [["app", "Check any pool on real mainnet data, read-only, copy the lines, and rob two sample vaults."]],
  ],
  [
    "Tests",
    [
      ["status", "Every part, its last result and how old it is, read live from testnet and GitHub."],
      ["test", "Your computer attacks the lock with random lies."],
      ["famous", "The prices of real thefts, sent to the contract that judges prices."],
    ],
  ],
  [
    "What came before",
    [
      ["earlier", "The earlier lock and our first try, with their records."],
      ["stop", "The emergency stop, step by step, and how often an attacker was faster."],
      ["live", "Our test pool with the stop. Set it off yourself."],
      ["replay", "February's attack, with a stop as early or as late as you like."],
      ["policy", "Try the stop's rule with other numbers."],
      ["evidence", "The stop's transactions, races and measurements."],
    ],
  ],
  [
    "Experiments",
    [
      ["risk", "How risky XLM's market is. Not deployed, and not part of the lock."],
      ["resilience", "A pool under stress, calculated. Not deployed, and not part of the lock."],
    ],
  ],
];

export function Archive({ names }: { names: Record<string, string> }) {
  return (
    <div className="run">
      <PageHead tool="archive">
        <h1>Archive</h1>
        <p className="lede">
          Every page that isn't in the menu. All of them still work, in this browser and without an install.
        </p>
      </PageHead>
      {GROUPS.map(([title, pages]) => (
        <section key={title} aria-label={title}>
          <h2>{title}</h2>
          <ul className="more">
            {pages.map(([key, says]) => (
              <li key={key}>
                <a href={`#/${key}`}>{names[key]}</a> <span>{says}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
