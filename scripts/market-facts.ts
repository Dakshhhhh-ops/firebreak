// The table and the numbers of docs/WHO-NEEDS-IT.md, worked out again from the newest reading of the pools, the lock's bill and the study of real loans.
// scripts/proof-table.ts writes the one and checks the other. Offline, needs nothing installed.
import { readFileSync, readdirSync } from "node:fs";
import { compute } from "../eval/attacks-elsewhere/count.ts";
import { LENT, compute as quiet, loansThen } from "../eval/attacks-elsewhere/quiet.ts";
import { count, paidBack } from "../eval/real-loans/callers.ts";

type Pool = {
  name: string;
  lends: boolean;
  lock: "door" | "door+switch" | "none" | "unknown";
  signatures: string;
  supplied_usd: number;
  borrowed_usd: number;
};
type Ceiling = { refused: unknown[] };
type Copy = {
  through: number;
  refused: { why: string }[];
  real_transactions_with_the_lock: { most_instructions: number; most_memory: number };
};
type Fit = {
  read_at: string;
  now: { pools: number; supplied_usd: number; supplied_pct: number; borrowed_pct: number };
  pools: Pool[];
};
const DEMAND = "packages/census/demand/",
  read = (path: string) => readFileSync(path, "utf8");
const newest = (): Fit =>
  JSON.parse(
    read(
      DEMAND +
        readdirSync(DEMAND)
          .filter((f) => f.endsWith(".fit.json"))
          .sort()
          .pop(),
    ),
  );
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/** Counted once: this takes two seconds, and the check asks for the facts again for every one of them. */
const { rows: before, all: calm } = quiet(),
  then = Object.fromEntries(LENT.map((id) => [id, loansThen(id)]));

const LOCK = {
  door: "the lock alone",
  "door+switch": "the lock, with a small contract in between",
  none: "none: new loans are off for good, or nobody can sign any more",
};
const ROWS: [label: string, names: string[], signs: string][] = [
  ["Fixed v2.1", ["FixedV2.1"], "4 of 7"],
  ["BLNT Fixed", ["BLNT Fixed"], "not listed"],
  [
    "3 of Precept",
    ["Precept USPC", "Precept deJAAA", "Precept XLM"],
    "not listed. This is no advice: they would first have to give up every right but the status, for good",
  ],
  ["YieldBloxV2", ["YieldBloxV2"], "not listed"],
  [
    "Orbit, Forex, Etherfuse, YieldBlent, Spectra PTs",
    ["Orbit", "Forex", "Etherfuse", "YieldBlent", "Spectra PTs"],
    "not listed",
  ],
  ["Fixed V2 and 3 of Precept", ["FixedV2", "Precept deJAAA (old)", "Precept earnUSDC", "Precept XLM (old)"], "-"],
];
const HEAD = [
  "Pool",
  "Lends today",
  "Supplied",
  "Borrowed",
  "Lock that fits",
  "Checks new loans",
  "Checks collateral that people in debt take out",
  "Who would sign",
];

/** One row for pools that get the same answer. Fails if they no longer do, or if a pool is missing. */
export function poolsTable(fit = newest()): string[] {
  const shown = ROWS.flatMap(([, names]) => names),
    missing = fit.pools.filter((p) => !shown.includes(p.name));
  if (missing.length || shown.length !== fit.pools.length)
    throw new Error(
      `docs/WHO-NEEDS-IT.md: its table and the reading hold other pools: ${missing.map((p) => p.name).join(", ")}`,
    );
  const rows = ROWS.map(([label, names, signs]) => {
    const pools = names.map((n) => fit.pools.find((p) => p.name === n)!),
      [{ lends, lock }] = pools;
    if (lock === "unknown" || pools.some((p) => p.lends !== lends || p.lock !== lock))
      throw new Error(`docs/WHO-NEEDS-IT.md: "${label}" is no longer one answer`);
    if (label === "Fixed v2.1" && !pools[0].signatures.startsWith(signs))
      throw new Error(`docs/WHO-NEEDS-IT.md: ${label} says ${pools[0].signatures}`);
    const sum = (k: "supplied_usd" | "borrowed_usd") => usd(pools.reduce((n, p) => n + p[k], 0)),
      checked = lock !== "none";
    return [
      label,
      lends ? "**yes**" : "no",
      sum("supplied_usd"),
      sum("borrowed_usd"),
      LOCK[lock],
      checked ? "yes" : "-",
      !checked ? "-" : lock === "door" ? "yes" : "**no**",
      signs,
    ];
  });
  return [HEAD, HEAD.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`);
}

/** What the live check printed when we ran it last. Your run shows other loans. */
export function liveBlock(): string[] {
  const dir = "eval/real-loans/",
    last = readdirSync(dir)
      .filter((f) => /^live-.*\.txt$/.test(f))
      .sort()
      .pop();
  return [
    "```text",
    "$ node eval/real-loans/live.ts --hours 168",
    ...read(dir + last)
      .trim()
      .split("\n"),
    "```",
  ];
}

/** The numbers in the sentences of that page and of the README's section, in the words they use. */
export function marketFacts(): string[] {
  const fit = newest(),
    bill = read("eval/lock-bill.md"),
    find = (what: RegExp) => {
      const m = bill.match(what);
      if (!m) throw new Error(`eval/lock-bill.md: ${what} is not in it`);
      return m.slice(1);
    };
  const [year, dollars, calls, signatures] = find(
      /about (\d+) XLM \((\$\d+)\) a year and (\d+) transactions, (\d+) signatures/,
    ),
    [price] = find(/One XLM was (\$[\d.]+) on/);
  const [code] = find(/Storage for the code \| [^|]+ \| ([\d.]+)/),
    [plain, locked] = find(/cost ([\d.]+) XLM straight at the pool and ([\d.]+) XLM through the lock/),
    [cents] = find(/which is ([\d.]+) US cents/);
  const open = ["Fixed v2.1", "BLNT Fixed"],
    { loans, straight, through } = count(open),
    back = paidBack(open);
  const alone = fit.pools.filter((p) => p.lock === "door").length;
  if (Number(signatures) !== Number(calls) * 4)
    throw new Error(
      "docs/WHO-NEEDS-IT.md says each transaction takes 4 signatures, and eval/lock-bill.md says otherwise",
    );
  if (fit.now.pools !== 2 || fit.pools.some((p) => p.lends && p.lock !== "door+switch"))
    throw new Error(
      "docs/WHO-NEEDS-IT.md says two pools lend and take the lock with a small contract in between, and the reading says otherwise",
    );
  const {
      count: { main },
      checked: { all, refused, real_prices, without_february },
    } = compute(),
    million = (n: number) => `$${(n / 1e6).toFixed(1)} million`;
  if (all.cases - refused.cases !== 4 || without_february.all.cases !== 19)
    throw new Error(
      "docs/WHO-NEEDS-IT.md names four cases that the rule does not refuse, and eval/attacks-elsewhere says otherwise",
    );
  const loansAt = (id: string) => `${then[id].refused.length || "none"} of ${then[id].judged}`;
  const share = (id: string, digits = 1) => {
      const r = before.find((b) => b.id === id)!;
      if ("no_data" in r) throw new Error(`${id} has no data`);
      return `${(r.share * 100).toFixed(digits)}%`;
    },
    luna = share("venus-2022-05");
  if (
    share("blizz-2022-05") !== luna ||
    before
      .filter((r) => "no_data" in r)
      .map((r) => r.id.split("-")[0])
      .sort()
      .join() !== "loopscale,mango,pando,polter"
  )
    throw new Error(
      "our pages give Venus and Blizz one share and name four cases without data, and eval/attacks-elsewhere/quiet says otherwise",
    );
  const copies = Object.values(
      JSON.parse(read("eval/rehearsal/results.json")) as Record<
        string,
        { loans: number; closed_status_2: Copy; closed_status_4: Copy }
      >,
    ),
    sum = (n: (c: (typeof copies)[number]) => number) => copies.reduce((s, c) => s + n(c), 0);
  const over = copies.flatMap((c) => [c.closed_status_2, c.closed_status_4]).flatMap((c) => c.refused),
    same = sum((c) => c.closed_status_2.through);
  if (
    sum((c) => c.closed_status_2.refused.length) !== 6 ||
    same !== sum((c) => c.closed_status_4.through) ||
    over.some((r) => r.why !== "OverCeiling")
  )
    throw new Error(
      "our pages say that the hourly ceiling refused six loans in the rehearsal, and eval/rehearsal/results.json says otherwise",
    );
  const heaviest = (k: "most_instructions" | "most_memory") =>
    (Math.max(...copies.map((c) => c.closed_status_2.real_transactions_with_the_lock[k])) / 1e6).toFixed(1);
  const blnt = (JSON.parse(read("eval/rehearsal/results.json")) as Record<string, { closed_status_2: Copy }>)[
      "blnt-fixed"
    ],
    largest = fit.pools.find((p) => p.name === "FixedV2.1")!;
  if (blnt.closed_status_2.refused.length !== 5)
    throw new Error(
      "our pages say five loans were refused at BLNT Fixed, and eval/rehearsal/results.json says otherwise",
    );
  const WORDS = ["none", "one", "two", "three", "four", "five", "six"],
    ceilings = Object.values(
      JSON.parse(read("eval/rehearsal/results.json")) as Record<string, { ceilings: Record<string, Ceiling> }>,
    );
  const at = (pct: number) =>
    WORDS[ceilings.reduce((n, c) => n + c.ceilings[`${pct}% of the deposits`].refused.length, 0)];
  return [
    `A ceiling of 10% would have refused ${at(10)}, and one of 20% ${at(20)}`,
    "from 10% up",
    "Of the other 100, an hourly ceiling of 5% refused six",
    "has the 22 calls",
    "about 235 XLM in the first year",
    "Why we recommend 5%",
    `${calm.without_any} of the ${calm.cases} cases with data`,
    `${loansAt("inverse-2022-04")} real loans`,
    `closed ${luna} of the time`,
    "in the 30 days before each attack",
    "In the 30 days before each attack",
    `closed ${share("tectonic-2026-08")} to ${share("moola-2022-10")} of the time`,
    `at Venus and Blizz ${luna}`,
    `${loansAt("inverse-2022-04")} at Inverse, ${loansAt("moonwell-2026-08")} at Moonwell and ${loansAt("tectonic-2026-08")} at Tectonic`,
    `${back.at_once} were repaid in the same transaction`,
    `${back.at_once} of them were repaid in the same transaction`,
    `Of the ${back.stayed_open} that stayed open, the hourly ceiling of 5% refused six, five of ${paidBack(["BLNT Fixed"]).stayed_open} at BLNT Fixed`,
    `${((100 * largest.supplied_usd) / fit.now.supplied_usd).toFixed(1)}% of that money`,
    `none of those ${loans} loans`,
    `repeated ${sum((c) => c.loans)} real loans`,
    `${same} ended as in reality`,
    `${heaviest("most_instructions")} of the 400 million instructions`,
    `${heaviest("most_memory")} of the 41.9 MB`,
    `${million(main.usd)} from ${main.protocols} lending protocols`,
    `in ${main.cases} cases`,
    `${million(main.returned_usd)} came back`,
    `The ${main.cases - all.cases} smaller cases`,
    `${real_prices.refused.cases} of them judged at prices`,
    `refused ${refused.cases} of the ${all.cases} largest`,
    `Four of the ${all.cases} count`,
    `only the ${all.cases} largest`,
    `${without_february.refused.cases} of 19`,
    `${fit.now.supplied_pct}% of the money in all ${fit.pools.length}`,
    `${fit.read_at.slice(0, 10)} ${fit.read_at.slice(11, 16)} UTC`,
    `the ${alone} open ones marked "alone"`,
    `${calls} transactions, each with 4 of 7 signatures`,
    `about ${year} XLM`,
    `about ${year} XLM a year and ${calls} transactions`,
    `${calls} transactions, about ${year} XLM`,
    `${dollars} at the ${price}`,
    `${Math.round(Number(code))} of it stores code`,
    `about ${year} XLM (${dollars}) a year`,
    `${plain} XLM straight at a pool`,
    `${locked} XLM through the lock`,
    `${cents} US cents more`,
    `Two of the ${fit.pools.length} opened pools`,
    `on ${Number(fit.read_at.slice(8, 10))} December 2026`,
    `${through.loans} of the ${loans} loans came through ${through.contracts} other contracts`,
    `${straight.loans} came straight from ${straight.borrowers} accounts`,
    `${back.at_once} of the ${loans} were paid back`,
    `${back.stayed_open} stayed open`,
    `${through.contracts} contracts`,
    // Not in a file of ours. Checked by hand, and each has its link and its row in CLAIMS.md.
    "Since 2020",
    "May 2022",
    "YieldBlox in February 2026",
    "since June 2026",
    "all from 2026",
    "more than 60% of the money",
    "last 15 minutes",
    "May 2026",
    "2% a minute, 10% a round",
    "YieldBloxV2 (for USDC, USDGLO and PYUSD)",
    "a fixed price of 1 with no feed",
    "22 June",
    "24 June",
    "lose $10M",
    "29 June",
    "18 December 2026",
    "Blend v2 itself",
    "$125,000 in prizes",
    "5% for its first audit",
    "7 to 21 weeks",
    "10 test dollars",
    "11 seconds",
    "By 01:14 UTC",
    "about 7 days",
    "92 of them code",
    "between 22 September",
    "13,159 rounds",
    "60% in one step",
    "6.9% from a second price",
  ];
}
