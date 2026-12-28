import { count, date } from "../lib/format";

type Pool = { name: string; lends: boolean | null; lock: "door" | "door+switch" | "none" | "unknown" };
/** Made by whoNeedsIt in scripts/build-data.mjs from eval/attacks-elsewhere and the newest packages/census/demand/*.fit.json. */
export type Needs = { usd: number; returned: number; protocols: number; cases: number; largest: number; refused: number; read_at: string; pools: Pool[] };

const REPO = "https://github.com/Dakshhhhh-ops/firebreak/blob/main/";
const LOCK: Record<Pool["lock"], string> = {
  door: "Fits. Checks new loans, and collateral that people in debt take out",
  "door+switch": "Fits, with a small contract in between. Checks new loans only",
  none: "Doesn't fit",
  unknown: "We can't tell",
};

export function WhoNeedsIt({ needs: n }: { needs: Needs | null }) {
  if (!n) return null;
  const lending = n.pools.filter((p) => p.lends), fits = lending.filter((p) => p.lock.startsWith("door")).length;
  const day = date(Date.parse(n.read_at) / 1000);
  const others = [false, null].flatMap((lends) => (Object.keys(LOCK) as Pool["lock"][]).map((lock) => ({ lends, lock, k: n.pools.filter((p) => p.lends === lends && p.lock === lock).length }))).filter((x) => x.k > 0);
  return (
    <section className="story-section lead-story needs">
      <div><p className="tour-tag">Stellar mainnet · {day}</p><h2>Who needs it?</h2></div>
      <div>
        <p>Since 2020 wrong prices took ${(n.usd / 1e6).toFixed(1)} million from {n.protocols} lending protocols, in {n.cases} cases. ${(n.returned / 1e6).toFixed(1)} million came back. Calculated afterwards, and if each price had been stored every five minutes, our rule would have refused {n.refused} of the {n.largest} largest. <a href={`${REPO}eval/attacks-elsewhere/README.md`}>Every case</a></p>
        <p>On Stellar {count(lending.length, "pool")} on Blend or a copy of it lent on {day}. In our tests the lock fits {fits === lending.length && fits === 2 ? "both" : `${fits} of them`}. No pool uses it. <a href={`${REPO}docs/WHO-NEEDS-IT.md`}>Pool by pool</a></p>
        <table>
          <thead><tr><th scope="col">Pool</th><th scope="col">New loans</th><th scope="col">Our lock</th></tr></thead>
          <tbody>
            {lending.map((p) => <tr key={p.name}><th scope="row">{p.name}</th><td>On</td><td>{LOCK[p.lock]}</td></tr>)}
            {others.map(({ lends, lock, k }) => <tr key={`${lends} ${lock}`}><th scope="row">{k} more</th><td>{lends === null ? "Not read" : "Off"}</td><td>{LOCK[lock]}</td></tr>)}
          </tbody>
        </table>
      </div>
    </section>
  );
}
