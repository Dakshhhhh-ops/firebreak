import readersJson from "../generated/readers.json";
import { count, date } from "../lib/format";

const million = (n: number) => `$${(Math.floor(n / 1e5) / 10).toFixed(1)} million`;

type Pool = { name: string; lends: boolean | null; lock: "door" | "door+switch" | "not advised" | "none" | "unknown" };
/** Made by whoNeedsIt in scripts/build-data.mjs from eval/attacks-elsewhere and the newest packages/census/demand/*.fit.json. */
export type Needs = {
  usd: number;
  returned: number;
  protocols: number;
  cases: number;
  largest: number;
  refused: number;
  at_real_prices: number;
  read_at: string;
  pools: Pool[];
  /** `soon`: open within 90 minutes of being created. `young`: opened in 2026 on code that the whole lock fits. */
  opened: number;
  soon: number;
  young: { pools: number; usd: number; largest_usd: number };
};

const REPO = "https://github.com/Dakshhhhh-ops/firebreak/blob/main/";
const readers = readersJson as {
  to: string;
  all: number;
  one_company: number;
  pools: number;
  pools_one_company: number;
} | null;
const WHO: [who: string, when: string, gets: string, to: string, button: string][] = [
  [
    "Your contract pays out by a price",
    "Before you trust it",
    "If that price is fit to use now",
    "#/price",
    "Check it",
  ],
  [
    "You open a pool on Blend's code",
    "Before you create it",
    "Which false prices would empty it, simulated",
    "#/plan",
    "Test your plan",
  ],
  [
    "You open a pool on Blend's code",
    "Before you decide on the lock",
    "A pool of your own behind it, on the test network",
    "#/open",
    "Open one",
  ],
  ["You lend", "Before a deposit", "Which pools hold your money, and how each checks a price", "#/check", "Look it up"],
];
const LOCK: Record<Pool["lock"], string> = {
  door: "Fits. Checks new loans, and collateral that people in debt take out",
  "door+switch": "Fits, with a small contract in between. Checks new loans only",
  "not advised":
    "We don't recommend it. It would check new loans only, and the owners would first have to give up every other right, for good",
  none: "Doesn't fit",
  unknown: "We can't tell",
};
/** Pools that lend a dollar token whose price is a fixed 1. lib/install.test.ts compares the list with the recorded price sources. */
export const NO_FEED = ["YieldBloxV2", "Orbit", "YieldBlent"];

export function WhoNeedsIt({ needs: n }: { needs: Needs | null }) {
  if (!n) return null;
  const lending = n.pools.filter((p) => p.lends),
    fits = lending.filter((p) => p.lock.startsWith("door")).length;
  const day = date(Date.parse(n.read_at) / 1000);
  const others = [false, null]
    .flatMap((lends) =>
      (Object.keys(LOCK) as Pool["lock"][]).map((lock) => ({
        lends,
        lock,
        names: n.pools.filter((p) => p.lends === lends && p.lock === lock).map((p) => p.name),
      })),
    )
    .filter((x) => x.names.length > 0);
  return (
    <section className="story-section lead-story needs">
      <div>
        <p className="tour-tag">Stellar mainnet · {day}</p>
        <h2>Who needs it?</h2>
      </div>
      <div>
        <p>
          <strong>Whoever writes a contract that pays out by a price.</strong>
          {readers && (
            <>
              {" "}
              {readers.all} awake contracts rely on a price feed, {readers.one_company} of them on one company's. None
              of them asked us.{" "}
              <a href={`${REPO}docs/WHO-READS-PRICES.md`}>Counted on {date(Date.parse(readers.to) / 1000)}</a>
            </>
          )}
        </p>
        <p className="actions">
          <a className="button" href="#/price">
            Check a price
          </a>{" "}
          <span>Free, no wallet. It only reads and warns</span>
        </p>
        <p>
          On <a href={`${REPO}docs/ANY-APP.md#on-a-copy-of-the-real-feeds`}>a copy of the main network's real feeds</a>,
          our sample vault with the check lent at the real XLM prices and refused when one source was false. When both
          had lied long enough, it paid too much. With EURC it refuses everybody.
        </p>
        <p>
          <strong>The example we built out furthest: the team about to open a lending pool on Blend's code.</strong> The
          whole lock fits there. It isn't audited, so start with <a href="#/plan">your plan</a>. Nobody outside uses any
          of this yet, and nobody has asked for it.
        </p>
        <p>
          <strong>What we found:</strong> {n.soon} of the {n.opened} opened pools on Blend's code or a copy of it were
          open within 90 minutes of being created.
          {readers && (
            <>
              {" "}
              And {readers.pools_one_company} of {readers.pools} awake lending pools with a price feed{" "}
              <a href={`${REPO}docs/WHO-READS-PRICES.md`}>rely on one company's</a>. That alone doesn't make a pool
              weak.
            </>
          )}
        </p>
        <p>
          <strong>How often:</strong> since 2020 wrong prices took {million(n.usd)} from {n.protocols} lending
          protocols. Calculated afterwards, and if each price had been stored every five minutes, our rule would have
          refused {n.refused} of the {n.largest} largest cases: {n.at_real_prices} at prices we read ourselves,{" "}
          {n.refused - n.at_real_prices} going by reports.{" "}
          <a href={`${REPO}eval/attacks-elsewhere/README.md`}>Every case</a> <a href="#/famous">Run them again</a>
        </p>
        <p>
          <strong>Why now:</strong> a Blend pool keeps its price source for good, so you choose before opening. The{" "}
          {n.young.pools} pools that opened in 2026 on code that the whole lock fits hold {million(n.young.usd)},{" "}
          {million(n.young.largest_usd)} of it in one.
        </p>
        <p>
          <strong>Others say it too,</strong> though not about us. The Stellar Development Foundation advises "
          <a href="https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices">
            multi-source consensus, and circuit breakers
          </a>
          ". BLNT's draft guide tells whoever opens a pool to test "
          <a href="https://github.com/BLNT-Protocol/blnt-contracts-v3/blob/e4d32d2b3b4aaaf8012198c0e606707742228c0a/docs/POOL_DEPLOYMENT.md">
            manipulated-market scenarios
          </a>
          ".
        </p>
        <table className="who">
          <thead>
            <tr>
              <th scope="col">Who</th>
              <th scope="col">When</th>
              <th scope="col">What you get</th>
              <th scope="col">Free, no wallet</th>
            </tr>
          </thead>
          <tbody>
            {WHO.map(([who, when, gets, to, button]) => (
              <tr key={to}>
                <th scope="row">{who}</th>
                <td data-l="When">{when}</td>
                <td data-l="What you get">{gets}</td>
                <td>
                  <a href={to}>{button}</a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          On Stellar {count(lending.length, "pool")} on Blend or a copy of it lent on {day}. In our tests the lock fits{" "}
          {fits === lending.length && fits === 2 ? "both" : `${fits} of them`}. No pool uses it.{" "}
          <a href={`${REPO}docs/WHO-NEEDS-IT.md`}>Pool by pool</a>
        </p>
        <details>
          <summary>All {n.pools.length} pools we read</summary>
          <table>
            <thead>
              <tr>
                <th scope="col">Pool</th>
                <th scope="col">New loans</th>
                <th scope="col">Our lock</th>
              </tr>
            </thead>
            <tbody>
              {lending.map((p) => (
                <tr key={p.name}>
                  <th scope="row">{p.name}</th>
                  <td>On</td>
                  <td>{LOCK[p.lock]}</td>
                </tr>
              ))}
              {others.map(({ lends, lock, names }) => {
                const fixed = lock === "door" ? NO_FEED.filter((x) => names.includes(x)) : [];
                return (
                  <tr key={`${lends} ${lock}`}>
                    <th scope="row">{names.length} more</th>
                    <td>{lends === null ? "Not read" : "Off"}</td>
                    <td>
                      {LOCK[lock]}
                      {fixed.length > 0 &&
                        `. But at ${new Intl.ListFormat("en-GB").format(fixed)} dollar tokens such as USDC count as exactly 1, with no price feed. The lock would refuse loans of those until the owners name a feed`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </details>
      </div>
    </section>
  );
}
