// Counts what visitors of the site really took out of the test pools. The rules are in packages/census/src/wall.ts, which the site uses too.
//   node scripts/wall-of-thieves.ts read --out <file>     goes on from the branch wall-of-thieves and writes the new state. --fresh reads everything from the beginning, and anybody can compare the two
//   node scripts/wall-of-thieves.ts show [--logs <dir>] [--json <file>] [--md <file>]   the count, from the branch or from <dir>/logs/wall.json
// Needs no key. The job is .github/workflows/evidence-wall-of-thieves.yml, and scripts/attack-job.sh puts the result on the branch.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { fetchRetry, liveTransport } from "../packages/census/src/transport.ts";
import { advance, wall, type Count, type PairRecord, type Side, type State } from "../packages/census/src/wall.ts";

const BRANCH = "https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/wall-of-thieves/logs/wall.json";
/** A visit takes 40 sUSTRY, the public log 40 every ten minutes. 100,000 last for about two weeks of the log and a thousand visits. */
const LOW = 100_000;
/** The network's faucet. A visit takes up to three times 10,000 XLM. */
const FAUCET = "GAIH3ULLFQ4DGSECF2AR555KZ4KNDGEKN4AFI4SU2M7B43MGK3QJZNSR",
  FAUCET_LOW = 30_000_000;

const {
  values: o,
  positionals: [phase],
} = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    fresh: { type: "boolean", default: false },
    logs: { type: "string" },
    json: { type: "string" },
    md: { type: "string" },
    svg: { type: "string" },
  },
});
const record = (name: string): PairRecord =>
    JSON.parse(readFileSync(new URL(`../deployments/${name}`, import.meta.url), "utf8")),
  net = liveTransport();

async function before(): Promise<State | null> {
  const r = await fetchRetry(BRANCH);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`the branch answered ${r.status}`);
  return r.json();
}
const n = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: 2 });
const LIES = {
  one: "one price source",
  all: "both price sources",
  always: "every price for as long as the locks look back",
};
const link = (s: Side | null) =>
  s
    ? `[${s.result === "paid" ? `took ${n(s.taken)} XLM` : s.result === "refused" ? "refused" : `failed, ${s.error === null ? "reason unknown" : `error ${s.error}`}`}](https://stellar.expert/explorer/testnet/tx/${s.tx})`
    : "not asked";
const row = (who: string, c: Count) =>
  `| ${who} | ${n(c.attempts)} | ${n(c.taken_open)} XLM | ${n(c.taken_locked)} XLM | ${n(c.refused)} | ${n(c.paid)} | ${n(c.failed)} | ${n(c.incomplete)} |`;
const page = (state: State) => {
  const w = wall(state);
  return [
    "# What thieves took from the test pools",
    "",
    `Attempts made on the site, read from Stellar's test network on ${w.made_at.slice(0, 16).replace("T", " ")} UTC. Test money, worth nothing. One person can make many attempts.`,
    "",
    "| | Attempts | Taken from the pool without a lock | Taken from the pool with ours | Our lock refused | Our lock paid | Failed for another reason, or one we don't know | Incomplete |",
    "|---|---|---|---|---|---|---|---|",
    row("Visitors", w.visitors),
    row("Run by us", w.us),
    "",
    "An attempt without our page's mark counts as ours. An incomplete one did not reach both pools, or the pool without a lock did not pay. It shows nothing about our lock, but what it took is in the sums.",
    "",
    "## The newest",
    "",
    "| When, UTC | What lied | Without a lock | With our lock | |",
    "|---|---|---|---|---|",
    ...w.newest.map(
      (a) =>
        `| ${a.at.slice(0, 16).replace("T", " ")} | ${a.lie ? LIES[a.lie] : "not known"} | ${link(a.open)} | ${link(a.locked)} | ${a.by_us ? "run by us" : ""}${a.complete ? "" : " incomplete"} |`,
    ),
    "",
  ].join("\n");
};

if (phase === "read" && o.out) {
  const state = await advance(
    net,
    { visitors: record("testnet-worst-visitors.json"), always: record("testnet-worst-always.json") },
    o.fresh ? null : await before(),
  );
  writeFileSync(o.out, JSON.stringify(state) + "\n");
  if (state.offered < LOW)
    console.log(
      `::warning::only ${n(state.offered)} sUSTRY are left in our offers, enough for ${n(state.offered / 40)} visits`,
    );
  const faucet = Number(
    (
      (await net.getJson(`https://horizon-testnet.stellar.org/accounts/${FAUCET}`)) as {
        body: { balances?: { asset_type: string; balance: string }[] } | null;
      }
    ).body?.balances?.find((b) => b.asset_type === "native")?.balance ?? NaN,
  );
  if (!(faucet >= FAUCET_LOW))
    console.log(`::warning::the network's faucet has ${n(faucet)} XLM left, or didn't answer`);
  console.log(
    `our offers have ${n(state.offered)} sUSTRY, enough for ${n(Math.floor(state.offered / 40))} visits. The faucet has ${n(faucet)} XLM`,
  );
  console.log(page(state));
} else if (phase === "show" || phase === "count") {
  const state = o.logs ? (JSON.parse(readFileSync(join(o.logs, "logs/wall.json"), "utf8")) as State) : await before();
  if (!state) throw new Error("there is no count yet");
  if (o.json) writeFileSync(o.json, JSON.stringify(wall(state), null, 1) + "\n");
  if (o.md) writeFileSync(o.md, page(state));
  console.log(page(state));
} else
  throw new Error(
    "usage: wall-of-thieves.ts read --out <file> [--fresh] | show [--logs <dir>] [--json <file>] [--md <file>]",
  );
