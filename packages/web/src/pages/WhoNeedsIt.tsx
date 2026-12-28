import readersJson from "../generated/readers.json";
import { count, date } from "../lib/format";

type Pool = { name: string; lends: boolean | null; lock: "door" | "door+switch" | "not advised" | "none" | "unknown" };
/** Made by whoNeedsIt in scripts/build-data.mjs from eval/attacks-elsewhere and the newest packages/census/demand/*.fit.json. */
export type Needs = { usd: number; returned: number; protocols: number; cases: number; largest: number; refused: number; at_real_prices: number; read_at: string; pools: Pool[] };

const REPO = "https://github.com/Dakshhhhh-ops/firebreak/blob/main/";
const readers = readersJson as { to: string; all: number; one_company: number } | null;
const LOCK: Record<Pool["lock"], string> = {
  door: "Fits. Checks new loans, and collateral that people in debt take out",
  "door+switch": "Fits, with a small contract in between. Checks new loans only",
  "not advised": "We don't recommend it. It would check new loans only, and the owners would first have to give up every other right, for good",
  none: "Doesn't fit",
  unknown: "We can't tell",
};
/** Pools that lend a dollar token whose price is a fixed 1. lib/install.test.ts compares the list with the recorded price sources. */
export const NO_FEED = ["YieldBloxV2", "Orbit", "YieldBlent"];

export function WhoNeedsIt({ needs: n }: { needs: Needs | null }) {
  if (!n) return null;
  const lending = n.pools.filter((p) => p.lends), fits = lending.filter((p) => p.lock.startsWith("door")).length;
  const day = date(Date.parse(n.read_at) / 1000);
  const others = [false, null].flatMap((lends) => (Object.keys(LOCK) as Pool["lock"][]).map((lock) => ({ lends, lock, names: n.pools.filter((p) => p.lends === lends && p.lock === lock).map((p) => p.name) }))).filter((x) => x.names.length > 0);
  return (
    <section className="story-section lead-story needs">
      <div><p className="tour-tag">Stellar mainnet · {day}</p><h2>Who needs it?</h2></div>
      <div>
        {readers && <p><strong>{readers.all} awake contracts on Stellar's main network rely on a price feed, {readers.one_company} of them on one company's.</strong> None of them asked us. <a href={`${REPO}docs/WHO-READS-PRICES.md`}>Counted on {date(Date.parse(readers.to) / 1000)}</a></p>}
        <p className="actions"><a className="button" href="#/price">Check the price yours reads</a> <span>Free, no wallet</span></p>
        <p>We went through {n.cases} cases since 2020 in which a wrong price cost a lending protocol money. Calculated afterwards, and if each price had been stored every five minutes, our rule would have refused {n.refused} of the {n.largest} largest: {n.at_real_prices} at prices we read ourselves, {n.refused - n.at_real_prices} going by reports. <a href={`${REPO}eval/attacks-elsewhere/README.md`}>Every case</a>{" "}<a href="#/famous">Run them again</a></p>
        <p>On Stellar {count(lending.length, "pool")} on Blend or a copy of it lent on {day}. In our tests the lock fits {fits === lending.length && fits === 2 ? "both" : `${fits} of them`}. No pool uses it. <a href={`${REPO}docs/WHO-NEEDS-IT.md`}>Pool by pool</a></p>
        <details><summary>All {n.pools.length} pools we read</summary><table>
          <thead><tr><th scope="col">Pool</th><th scope="col">New loans</th><th scope="col">Our lock</th></tr></thead>
          <tbody>
            {lending.map((p) => <tr key={p.name}><th scope="row">{p.name}</th><td>On</td><td>{LOCK[p.lock]}</td></tr>)}
            {others.map(({ lends, lock, names }) => {
              const fixed = lock === "door" ? NO_FEED.filter((x) => names.includes(x)) : [];
              return <tr key={`${lends} ${lock}`}><th scope="row">{names.length} more</th><td>{lends === null ? "Not read" : "Off"}</td><td>{LOCK[lock]}{fixed.length > 0 && `. But at ${new Intl.ListFormat("en-GB").format(fixed)} dollar tokens such as USDC count as exactly 1, with no price feed. The lock would refuse loans of those until the owners name a feed`}</td></tr>;
            })}
          </tbody>
        </table></details>
      </div>
    </section>
  );
}
