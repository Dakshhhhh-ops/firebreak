// Writes the recorded runs into README.md and docs/PROOF.md and draws the README's picture, so they can't drift from deployments/testnet.json and testnet-door.json.
//   node scripts/proof-table.ts           rewrites the blocks between the markers and docs/img/attack*.svg
//   node scripts/proof-table.ts --check   fails if any of that is out of date, if a number in one of the PAGES differs from its source, if a link between our pages leads nowhere, or if a placeholder is left
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { posix } from "node:path";
import { countRace } from "../packages/web/scripts/race-counts.mjs";
import { attackOf, attackPicture, day, dollars } from "./attack-picture.ts";
import type { DoorRecord } from "./door-lib.ts";
import { liveBlock, marketFacts, poolsTable } from "./market-facts.ts";
import type { TwinPool, Twins, TwinStep, TxEntry } from "./lib.ts";
import { compute, count as elsewhere } from "../eval/attacks-elsewhere/count.ts";
import { BLEND, collect, SKIP_FILES } from "./blend-hashes.ts";
import { inWords, stopsOn } from "../packages/web/src/lib/tour.ts";
import type { WorstRecord } from "./worst-price-log.ts"; // only the type, because that program runs when it is loaded

type Step = { step: string; tx?: { hash: string; ok: boolean; error?: string } };
type Contracts = Record<string, { id: string }>;
/** The fields of a census that the README's numbers come from. */
type CensusPool = {
  status: number;
  can_install: string;
  backstop_data: { tokens: number };
  money: { supplied_usd: number; borrowed_usd: number };
  contract: { owner_control: { account: { thresholds: { med: number }; signers: { weight: number }[] } } };
};
type DemandPool = {
  group: string;
  writes: { before: number; after: number; time: string; by: string }[];
  now: { status: number; install_route: string; admin_code?: string; supplied_usd: number };
};
const read = (path: string) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const json = (path: string) => JSON.parse(read(path));
const record = json("deployments/testnet.json") as {
  contracts: Contracts;
  scenario: { steps: Step[] };
  sandbox: { contracts: Contracts };
  status_admin: { contracts: Contracts; steps: Step[] };
  twins?: Twins;
};
const door = json("deployments/testnet-door.json") as DoorRecord,
  worst = json("deployments/testnet-worst-price.json") as WorstRecord;

const EXPLORER = "https://stellar.expert/explorer/testnet";

/** The start of the recorded step's name, what a reader should see, and whether the network accepted or refused it. */
const MAIN: [string, string, "accepted" | "refused"][] = [
  ["Trigger at a normal price", "At a normal price nobody can trigger", "refused"],
  ["Trigger in Active mode", "After a bad price an outsider stops new borrowing", "accepted"],
  ["Borrow of 50,000 tUSDC", "The 50,000 tUSDC loan that a dry run still allowed before the stop", "refused"],
  ["Supplier withdraws", "A supplier still gets money out", "accepted"],
  ["Outsider calls the guardian", "An outsider tries to lift the stop", "refused"],
  ["Recovery after", "After 6 normal prices and about 30 minutes an outsider reopens the pool", "accepted"],
];
const OWNERS: [string, string, "accepted" | "refused"][] = [
  ["The other DAO tries to accept", "A guardian with other owners tries to take a spare admin contract", "refused"],
  ["Hand-over with three of the seven", "Three of seven signatures try to hand the pool over", "refused"],
  ["Multisig makes the guardian accept it", "Four signatures complete the hand-over", "accepted"],
  ["Trigger in Active mode", "An outsider stops borrowing through the pool's own admin contract", "accepted"],
  ["Borrow of 50,000 tUSDC", "The loan after the stop", "refused"],
  ["Multisig lifts the freeze with the lane closed", "The owners overrule Firebreak", "accepted"],
  ["Multisig accepts it", "The owners take full control back", "accepted"],
];

function rows(steps: Step[], wanted: typeof MAIN): string[] {
  return wanted.map(([name, text, outcome]) => {
    const tx = steps.find((s) => s.step.startsWith(name))?.tx;
    if (!tx) throw new Error(`testnet.json has no recorded step "${name}"`);
    if (tx.ok !== (outcome === "accepted")) throw new Error(`"${name}" was not ${outcome} on the ledger`);
    return `| ${text} | ${outcome}${tx.error ? ` (${tx.error})` : ""} | [${tx.hash.slice(0, 8)}](${EXPLORER}/tx/${tx.hash}) |`;
  });
}
const contract = (label: string, c?: { id: string }) => `| ${label} | [${c!.id}](${EXPLORER}/contract/${c!.id}) |`;

const head = "| What happens | The network's answer | Transaction |\n|---|---|---|";
const proof = [
  "**The emergency stop on our main test pool**",
  "",
  head,
  ...rows(record.scenario.steps, MAIN),
  "",
  "**The route for Fixed v2.1**, on our own pool with the same admin contract code as mainnet and a real 4-of-7 multisig",
  "",
  head,
  ...rows(record.status_admin.steps, OWNERS),
  "",
  "| Contract on testnet | Address |",
  "|---|---|",
  contract("Main pool", record.contracts.pool),
  contract("Its guardian", record.contracts.guardian),
  contract("Its policy engine", record.contracts.policy_engine),
  contract("Pool behind a status-only admin", record.status_admin.contracts.pool),
  contract("Public sandbox pool", record.sandbox.contracts.pool),
];

// ---- the price door
const utc = (t: string) => `${day(t)}, ${t.slice(11, 16)} UTC`;
const link = (text: string, tx: TxEntry) => `[${text}](${EXPLORER}/tx/${tx.hash})`;

/** The picture of one attack on two pools, and every loan of it, both for docs/PROOF.md. attackOf refuses a record in which one of them ended differently. */
function attackBlocks(d: DoorRecord): { picture: string[]; loans: string[] } {
  const run = attackOf(d),
    asked = d.loans.map((l) => dollars(l.usd)),
    honest = dollars(run.honest.door.usd);
  const got = (p: "open" | "door") => dollars(run.loans.reduce((n, l) => n + l[p].usd, 0));
  const pool = (p: "open" | "door") =>
    `[${p === "open" ? "Without" : "With"} Firebreak](${EXPLORER}/contract/${d.contracts[`${p}_pool`].id})`;
  const alt = `The same false price hits two equal lending pools. The one without Firebreak pays the attacker ${got("open")} in ${asked.length} loans, and the one with it pays ${got("door")}.`,
    scale = `1/${Math.round(Number(d.loans[0].february_amount) / (Number(d.loans[0].amount) / 1e7))} of February's amounts`;
  const picture = `<picture><source media="(prefers-reduced-motion: reduce)" srcset="img/attack-still.svg"><img src="img/attack.svg" width="700" alt="${alt}"></picture>`;
  const loans = [
    `| Who asks for how much | ${pool("open")} | ${pool("door")} |`,
    "|---|---|---|",
    `| An honest user, ${honest} at the normal price | ${link("paid", run.honest.open)} | ${link("paid", run.honest.door.tx)} |`,
    ...run.loans.map(
      (l, i) =>
        `| The attacker, ${asked[i]} at the false price | ${link("paid", l.open.tx)} | ${link("refused", l.door.tx)} |`,
    ),
    `| **The attacker got** | **${got("open")}** | **${got("door")}** |`,
    `| What still gets past the lock: ${dollars(run.loss.usd)} for collateral worth ${dollars((Number(d.collateral) / 1e7) * d.prices.normal)}, once its second price source is false too | not asked | **${link("paid", run.loss.tx)}** |`,
    "",
    `Recorded on ${day(run.from)}, ${run.from.slice(11, 16)} to ${run.to.slice(11, 16)} UTC, on Stellar's test network, where tokens are worth nothing, at ${scale}. We ${link("set the false price", run.false_price)}. No bot was running, and nobody sent a stop. "Refused" is the lock's own answer: the transaction went through and moved no money. Straight at the pool, past the lock, the same loans failed (${run.loans.map((l, i) => link(`${i + 1}`, l.straight.tx)).join(", ")}).`,
  ];
  return { picture: [picture], loans };
}

/** Lock v3 and, at an equal pool in the same seconds, the lock that only compares its two sources: deployments/testnet-lock-v3.json. Refuses a record that ended in another way than README.md and JUDGE.md say. */
const v3 = json("deployments/testnet-lock-v3.json") as WorstRecord & {
  story: { steps: { pool: string; step: string; answer: string; tx: TxEntry }[] };
};
function v3Pair() {
  const steps = v3.story.steps,
    at = (pool: string, start: string) => steps.find((s) => s.pool === pool && s.step.startsWith(start))!;
  const paid = at("present", "THE ATTACK"),
    refused = at("new", "THE ATTACK"),
    out = at("present", "A borrower in debt"),
    kept = at("new", "A borrower in debt"),
    honest = at("new", "The same wallet in the same false minutes"),
    loss = at("new", "A LOSS"),
    ceiling = at("new", "The same loan once more");
  if (
    v3.story.min_history !== HISTORY ||
    paid.answer !== "Done" ||
    refused.answer !== "contract #8" ||
    out.answer !== "Done" ||
    kept.answer !== "contract #8" ||
    honest.answer !== "Done" ||
    loss.answer !== "Done" ||
    ceiling.answer !== "contract #2"
  )
    throw new Error("testnet-lock-v3.json: its story ended in another way than README.md says");
  if (paid.tx.ledger !== refused.tx.ledger || out.tx.ledger !== kept.tx.ledger)
    throw new Error(
      "testnet-lock-v3.json: README.md says that both requests came in the same second, and their ledgers differ",
    );
  if (
    createHash("sha256").update(readFileSync("deployments/wasm/firebreak_door_v3.wasm")).digest("hex") !==
    v3.contracts.new_lock.wasm_sha256
  )
    throw new Error("testnet-lock-v3.json: its lock is not deployments/wasm/firebreak_door_v3.wasm");
  const url = (s: { tx: TxEntry }) => `${EXPLORER}/tx/${s.tx.hash}`,
    worth = (price: number) => `$${((Number(v3.collateral) / 1e7) * price).toFixed(2)}`,
    when = new Date(refused.tx.closed_at).toISOString();
  return {
    paid: url(paid),
    failed: url(refused),
    out: url(out),
    kept: url(kept),
    during: url(honest),
    loss: url(loss),
    ceiling: url(ceiling),
    xlm: (Number(v3.loans[0].amount) / 1e7).toFixed(2),
    usd: `$${v3.loans[0].usd.toFixed(2)}`,
    honest: Number(v3.small_loan) / 1e7,
    later: (Date.parse(honest.tx.closed_at) - Date.parse(when)) / 1000,
    at: `${day(when)}, ${when.slice(11, 19)} UTC`,
    worth: worth(v3.prices.normal),
    normal: `$${v3.prices.normal}`,
    bad: `$${v3.prices.bad}`,
  };
}
/** What the locks lent in the tests, from docs/WORST-PRICE.md. */
function lieTable() {
  const page = read("docs/WORST-PRICE.md"),
    row = (start: string) =>
      page
        .split("\n")
        .find((l) => l.startsWith(start))!
        .replaceAll("*", "")
        .split("|")
        .slice(2, 6)
        .map((c) => c.trim());
  if (
    !page.includes("collateral is worth $100, an honest loan is $67") ||
    !page.includes(
      "| Deployed lock lends | Deployed, with a ceiling of 500 an hour | With the rule | With the rule and the ceiling |",
    )
  )
    throw new Error("docs/WORST-PRICE.md no longer says what its table starts from");
  const [old, , short] = row("| 1, 5 or 19 rounds"),
    [, old_ceiling, full, ceiling] = row("| **20 rounds");
  if (!ceiling) throw new Error("docs/WORST-PRICE.md: its table has fewer columns");
  return { old, short, full, ceiling, old_ceiling };
}
/** The new lock's random calls and planted mistakes, from the same page. */
function tested(): string[] {
  const page = read("docs/WORST-PRICE.md"),
    calls = page.match(/, ([\d,]+) calls, we found no uncovered one that passed/),
    planted = page.match(/\*\*(\d+) \[planted mistakes\]\([^)]*\), and all (\d+) were noticed/);
  if (!calls || !planted || planted[1] !== planted[2])
    throw new Error(
      "docs/WORST-PRICE.md no longer says that no uncovered call passed and every planted mistake was noticed",
    );
  return [
    `${calls[1]} random calls`,
    `${planted[1]} mistakes in its code by hand`,
    `We planted ${planted[1]} in the lock`,
    `caught all ${planted[2]}`,
  ];
}
/** Stands next to the lock's first big claim, on both pages and on the site. Never without its second half. */
const HOLDS =
  "In our test, with a complete price history, the lock held until every price had been false for 95 minutes. It can give way sooner when a price has been missing for long, or right after a real, hard price move.";
/** The setting of the present lock, and the study with it. The first record and the first study ran with 9. */
const HISTORY = 18;
function study() {
  const r = json("eval/worst-price/results.json");
  if (r.min_history !== HISTORY)
    throw new Error(`eval/worst-price/results.json isn't measured with min_history ${HISTORY}`);
  return r;
}
/** That attack in words: README.md has the two results and how long a lie has to last, JUDGE.md the details. The table comes from docs/WORST-PRICE.md, whose tests fail if the contract answers otherwise. */
function pairBlock(short: boolean): string[] {
  const p = v3Pair(),
    t = lieTable(),
    chosen = `Both locks want at least ${HISTORY} of the 19 earlier prices.`;
  if (!short)
    return [
      `On ${p.at}, two equal test pools got the same request in the same second: ${p.xlm} XLM (${p.usd}) for collateral worth ${p.worth}. Both price sources, which are ours, said ${p.bad} for a token worth ${p.normal}.`,
      "",
      `- **The pool that only compares its two sources [paid](${p.paid}),** because the two sources agreed.`,
      `- **The pool with our lock [refused](${p.failed}):** the transaction fails with error 8 (NotCovered), so nothing moves.`,
      `- **A borrower in debt asked both to take collateral out at that price.** The first [let it out](${p.out}), our lock [refused](${p.kept}). A failed transaction here is the lock refusing (error #8); nothing moved.`,
      "",
      `${p.later} seconds later, while the lie went on, the refused person [got an honest loan](${p.during}) of ${p.honest} XLM from the same lock. ${chosen}`,
      "",
      HOLDS,
      `With every price in the window false, the lock [paid](${p.loss}) too, and then the ceiling [refused](${p.ceiling}) a second wallet.`,
    ];
  return [
    `Two equal test pools got the same request in the same second: ${p.xlm} XLM (${p.usd}) for collateral worth ${p.worth}. Every price source lied. ${chosen}`,
    "",
    `- **The pool that only compares its two sources [paid](${p.paid}).**`,
    `- **The pool with our lock [refused](${p.failed}).** The transaction fails with error 8 (NotCovered), so nothing moves.`,
    `- **A borrower in debt asked to take collateral out at that price:** the first [let it out](${p.out}), our lock [refused](${p.kept}). A failed transaction here is the lock refusing (error #8); nothing moved.`,
    "",
    "| With a complete price history, the lie has lasted | The lock lends on $100 | Comparing two sources alone lends |",
    "|---|---|---|",
    `| up to 90 minutes | ${t.short}, the honest limit | ${t.old} |`,
    `| 95 minutes | ${t.full} | ${t.old} |`,
    `| 95 minutes, with a ceiling of $500 an hour | ${t.ceiling} | ${t.old_ceiling} |`,
  ];
}

// ---- the row of large numbers
/** The calls in the saved lines of a run with the second program. */
const compared = (file: string) =>
  [...read(`eval/model-runs/${file}`).matchAll(/ (\d+) calls, no difference/g)].reduce(
    (n, [, calls]) => n + Number(calls),
    0,
  );
/** Native code and built files, from the table under "Run it yourself". The systematic search makes the same calls on both, so they count once. The random one starts from other seeds, so they add up. */
function searched(row: string, same: boolean): number {
  const [native, built] = [
    ...read("docs/DOOR-ATTACKS.md")
      .split("\n")
      .find((l) => l.startsWith(`| ${row} |`))!
      .matchAll(/([\d,]+) calls/g),
  ].map((m) => Number(m[1].replaceAll(",", "")));
  if (same !== (native === built))
    throw new Error(
      `docs/DOOR-ATTACKS.md: "${row}" ran ${native} and ${built} calls, and our pages ${same ? "count them once" : "add them up"}`,
    );
  return same ? native : native + built;
}
/** The old lock's test calls on Blend's own pool code. The second program also made 720,697 on the built files. Those stay apart, because they are the same comparison on another build. */
const testCalls = () =>
  (
    searched("Every kind of request, alone and in every pair", true) +
    searched("Random calls by five people", false) +
    compared("run-2-native.txt")
  ).toLocaleString("en-US");
/** The lock's own log attacks two equal pools with every price source false. The other pool only compares its two sources. */
const LIVE = "worst-price-log";
/** README.md and the site show the same four, in this order. The site reads eval/numbers.json. */
function numbers() {
  const { main } = elsewhere(),
    million = (n: number, digits: number) =>
      `$${(Math.floor(n / 10 ** (6 - digits)) / 10 ** digits).toFixed(digits)} million`; // cut, never rounded up
  const { old, short } = lieTable();
  return [
    {
      number: million(main.usd, 1),
      words: "taken by wrong prices since 2020",
      beside: `${main.protocols} lending protocols. $${(Math.round(main.returned_usd / 1e5) / 10).toFixed(1)} million came back`,
      proof: "eval/attacks-elsewhere/README.md",
    },
    {
      number: million(json("eval/replay-yieldblox.json").borrowed_usd_without_firebreak, 2),
      words: "of it from YieldBlox on Stellar",
      beside: "one false price on 22 February 2026",
      proof: "docs/DETAILS.md#the-incident-22-feb-2026-utc",
    },
    {
      number: `${old} → ${short}`,
      words: "lent on $100 while all sources lie",
      beside: "without and with our second check, in our test",
      proof: "docs/WORST-PRICE.md#what-it-stops",
    },
    // The log counts this one after every round, on the branch in its link.
    {
      number: null,
      words: "thefts our test pool paid",
      beside: "with the lock, while every source lies",
      proof: `https://github.com/Dakshhhhh-ops/firebreak/tree/${LIVE}`,
    },
  ];
}
const still = () => numbers().flatMap((n) => (n.number ? [{ ...n, number: n.number }] : []));
const capital = (words: string) => words[0].toUpperCase() + words.slice(1);
function numbersBlock(): string[] {
  const live = numbers()[3];
  return [
    ...still().map(
      (n, i) =>
        `[![${n.number.replace("→", "to")} ${n.words}. ${capital(n.beside)}](docs/img/number-${i + 1}.svg)](${n.proof})`,
    ),
    "",
    `[![Live count: ${live.words}. ${capital(live.beside)}](https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/${LIVE}/badge.svg)](${live.proof})`,
  ];
}
/** A card with a background of its own, so that it reads the same on GitHub's light and dark pages. Three fit side by side, and the empty strip below keeps them apart on a phone. */
function numberPicture({ number, words, beside }: { number: string; words: string; beside: string }): string {
  const line = (y: number, size: number, weight: number, fill: string, text: string) =>
    `  <text x="135" y="${y}" font-family="Segoe UI,Helvetica Neue,Helvetica,Arial,sans-serif" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="middle">${text}</text>`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="270" height="132" viewBox="0 0 270 132" role="img" aria-label="${number.replace("→", "to")} ${words}. ${capital(beside)}">`,
    '  <rect width="270" height="124" rx="6" fill="#13212e"/>',
    line(55, 36, 700, "#fff", number),
    line(83, 14, 600, "#fff", words),
    line(105, 11, 400, "#b9c4ce", beside),
    "</svg>",
    "",
  ].join("\n");
}

/** Every step of the door's recorded story, also the loan it lost. */
function doorBlock({ contracts, story }: DoorRecord): string[] {
  const pool = { open: "without", door: "with", both: "both" };
  return [
    "| Pool | What happens | Answer | What the network shows afterwards |",
    "|---|---|---|---|",
    // The record says "door" for what our pages call the lock.
    ...story!.steps.map(
      (s) =>
        `| ${pool[s.pool]} | ${s.step.replace(/\bdoor\b/g, "lock")} | ${link(s.answer, s.tx)} | ${s.observed.replace(/\bdoor\b/g, "lock")} |`,
    ),
    "",
    "| Contract on testnet | Address |",
    "|---|---|",
    contract("Pool without the lock", contracts.open_pool),
    contract("Pool with the lock", contracts.door_pool),
    contract("The lock", contracts.door),
    contract("Its policy engine", contracts.engine),
    contract("Price source A, which both pools use", contracts.feed_a),
    contract("Price source B, the lock's second source", contracts.feed_b),
  ];
}

// ---- the emergency stop: two pools, one attack
const twinPools = ({ contracts }: Twins) =>
  (["control", "protected"] as const)
    .map(
      (p) => `[${p === "control" ? "Without" : "With"} Firebreak](${EXPLORER}/contract/${contracts[`${p}_pool`].id})`,
    )
    .join(" | ");
const races = countRace(json("eval/race.json"))!;

function twinsBlock(t: Twins): string[] {
  const { steps = [], summary, race } = t;
  if (!summary || !race?.rounds.length) throw new Error("testnet.json has no finished twins story or no race rounds");
  const step = (part: TwinStep["part"], pool: TwinStep["pool"], name: string, ok: boolean): TwinStep => {
    const s = steps.find((x) => x.part === part && x.pool === pool && x.step.startsWith(name));
    if (!s) throw new Error(`testnet.json has no twins step "${name}" on ${pool}`);
    if (s.tx.ok !== ok) throw new Error(`"${name}" on ${pool} was not ${ok ? "accepted" : "refused"} on the ledger`);
    return s;
  };
  const answer = ({ tx }: TwinStep, yes: string) => link(tx.ok ? yes : `refused (${tx.error})`, tx);
  const price = (s: TwinStep) => `| ${s.step} | ${link("published", s.tx)} | same price |`;
  const loans = steps.filter((s) => s.part === "attack" && s.pool === "control" && s.loan !== undefined);
  const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
  const total = (p: TwinPool) => `lent ${usd(summary[p].lent_usd)}, refused ${usd(summary[p].refused_usd)}`;
  const won = race.rounds.filter((r) => r.borrow.ok).length;
  if (won !== race.attacker_won)
    throw new Error(`the attacker's loans went through in ${won} rounds, but the record says ${race.attacker_won}`);
  return [
    `| What happens | ${twinPools(t)} |`,
    "|---|---|---|",
    price(step("attack", "both", "Bad price", true)),
    `| An outsider calls \`trigger\` | nothing to call | ${answer(step("attack", "protected", "Trigger", true), "borrowing stopped")} |`,
    ...loans.map(
      ({ step: name }) =>
        `| ${name} | ${answer(step("attack", "control", name, true), "lent")} | ${answer(step("attack", "protected", name, false), "lent")} |`,
    ),
    `| **In total** | **${total("control")}** | **${total("protected")}** |`,
    price(step("honest", "both", "A large but ordinary move", true)),
    `| An outsider calls \`trigger\` | nothing to call | ${answer(step("honest", "protected", "Trigger", false), "")} |`,
    `| An ordinary loan | ${answer(step("honest", "control", "The user borrows", true), "lent")} | ${answer(step("honest", "protected", "The user borrows", true), "lent")} |`,
    "",
    "**Here we sent the trigger before the first loan.** It shows what the stop does, not that it always comes in time.",
    "",
    `**We also recorded races on the protected pool,** one trigger against one attack. The attacker won ${won} of ${race.rounds.length}: ${race.rounds.map((r, i) => link(`${i + 1} ${r.borrow.ok ? "lent" : "refused"}`, r.borrow)).join(", ")}. These rounds are a demonstration. The ${races.setups.reduce((n, s) => n + s.rounds, 0)} counted rounds in [RACE.md](RACE.md) are the measurement.`,
  ];
}
if (!record.twins) throw new Error("testnet.json has no twins");

// ---- the numbers in the sentences of the pages that most people read
const PAGES = ["README.md", "JUDGE.md", "docs/JUDGE-MORE.md", "docs/MORE.md", "docs/WHO-NEEDS-IT.md"];
/** Parts of other pages that are checked in the same way: what stands between their `checked` marks. */
const PARTS = ["docs/VERIFICATION.md", "docs/DETAILS.md"];
function checkedPart(path: string): string {
  const parts = [...read(path).matchAll(/<!-- checked:start[^>]*-->([^]*?)<!-- checked:end -->/g)].map((m) => m[1]);
  if (!parts.length) throw new Error(`${path} has no part between checked marks`);
  return parts.join("\n");
}
/**
 * Every one of them, worked out again from its file, in the words these pages use. A number that is not in here has no source, and the check fails.
 * No count may hold the same thing twice. Where a file does that, this takes it out again.
 */
function facts(): string[] {
  const { starts, borrowed_usd_without_firebreak: borrowed } = json("eval/replay-yieldblox.json");
  const [loan1, , loan3] = starts.first_bad_round.seconds_to_each_borrow,
    night = new Date(starts.first_bad_round.ts * 1000).toISOString().slice(0, 10);
  const onIce =
    Date.parse(`${night}T${read("docs/SPEC.md").match(/\| (\d\d:\d\d:\d\d) \| \d+ \| Pool goes on ice/)![1]}Z`) / 1000;
  const alone = races.setups.filter((s) => s.triggers === 1 && s.attacks === 1),
    sum = (k: "rounds" | "attacker_won") => alone.reduce((n, s) => n + s[k], 0);
  const feb = races.february!;
  if (feb.paid_with_firebreak || feb.paid_with_check_only !== feb.rounds)
    throw new Error(
      "the README says the stop always won behind the pool's own check, and eval/race.json says otherwise",
    );
  const census = json(
    `packages/census/snapshots/${readdirSync("packages/census/snapshots")
      .filter((f) => f.endsWith(".json"))
      .sort()
      .pop()}`,
  );
  const {
      contract: {
        owner_control: { account },
      },
    } = (census.pools as CensusPool[]).find((p) => p.can_install === "yes" && p.status <= 1)!,
    million = (n: number) => `$${(n / 1e6).toFixed(2)}M`;
  const signatures = `${account.thresholds.med} of ${account.signers.filter((s) => s.weight > 0).length} signatures`;
  const [, xlm] = read("packages/web/src/lib/holders.ts").match(/xlm: ([\d.]+),\s*usdc_debt: ([\d.]+)/)!;
  const { earlier, later } = json("eval/fixed-v2.1-example.json").reserves[0].periods;
  const share = "5%",
    {
      from,
      to,
      total: judged,
      flash_loans: flash,
      hourly_limit: {
        door: {
          requests,
          refused: { [share]: ceiling },
        },
      },
    } = json("eval/real-loans/results.json");
  const demand = readdirSync("packages/census/demand")
    .filter((f) => f.endsWith(".json"))
    .sort()
    .pop();
  const all = (json(`packages/census/demand/${demand}`).pools as DemandPool[])
    .filter((p) => p.group !== "Scheduled")
    .map((p) => ({ ...p, opened: p.writes.find((w) => w.before === 6 && w.after !== 6)!.time }));
  // An account that can sign, a vote, or a contract whose function list has a call to anything: `invoke` at ce84b965, `execute` at c514d35e.
  const full = all.filter(
    (p) =>
      ["admin-key", "governor-vote"].includes(p.now.install_route) ||
      /^(ce84b965|c514d35e)/.test(p.now.admin_code ?? ""),
  );
  const young = all.filter((p) => p.opened >= "2026");
  if (full.some((p) => p.now.status < 2))
    throw new Error(
      "docs/WHO-NEEDS-IT.md says new loans are off in every pool whose admin has the full role, and the census says otherwise",
    );
  const off = all.flatMap((p) =>
      p.writes
        .filter((w) => w.before < 2 && w.after >= 2 && w.after < 6)
        .map((w) => ({ ...w, holds: p.now.supplied_usd })),
    ),
    by = (who: string) => off.filter((w) => w.by === who).length;
  const other = young.filter((p) => p.group !== "Blend v2").length,
    small = off.filter((w) => w.holds < 1000).length,
    ran = (code: string) => young.filter((p) => p.group === code).length;
  const calls = (row: string, same: boolean) => searched(row, same).toLocaleString("en-US");
  const outside = read("docs/OUTSIDE-CHECKS.md"),
    twice = Number(outside.match(/counts each of the (\d+) places twice/)![1]);
  const [found, fixed, left] = [1, 2, 3].map((i) =>
    [...outside.matchAll(/^\| \[[^|]+\|[^|]+\| (\d+) \| (\d+) \| (\d+) \|$/gm)].reduce((n, m) => n + Number(m[i]), 0),
  );
  if (found !== fixed + left)
    throw new Error(`docs/OUTSIDE-CHECKS.md: ${fixed} fixed and ${left} left do not make ${found}`);
  const watched = 1798381200,
    rounds = read("eval/live-shadow-fixed-v2.1.jsonl")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l))
      .filter((r) => "backfilled" in r && r.ts <= watched);
  const passed = json("eval/second-sources/results.json").requests.total;
  if (passed.allowed !== passed.requests)
    throw new Error(
      "the README says every request would have passed with a second source, and eval/second-sources/results.json says otherwise",
    );
  const users = (
    JSON.parse(read("eval/ten-users/summary.json")) as {
      run: string;
      calls: number;
      disagreements: unknown[];
      episodes: { short_usd: number }[];
    }[]
  ).filter((r) => /^(history|second-source)/.test(r.run));
  if (users.length !== 4 || users.some((r) => r.disagreements.length))
    throw new Error(
      "README.md says that all calls of the ten users were answered as the rules say, and eval/ten-users/summary.json says otherwise",
    );
  // README.md and JUDGE.md name one pool for every loan that can't be judged
  const blent = read("eval/real-loans/verdicts.csv")
      .split("\n")
      .filter((l) => l.includes(",YieldBlent,borrow,")),
    unjudged = blent.filter((l) => l.includes(",can't be judged,")).length;
  if (unjudged !== judged["can't be judged"])
    throw new Error(
      `eval/real-loans/verdicts.csv has ${unjudged} loans at YieldBlent that can't be judged, and results.json has ${judged["can't be judged"]} in all`,
    );
  const {
    read_at: counted,
    paid_back: paid,
    lend_today: { all: again },
  } = json("eval/lenders/results.json");
  type Sizes = Record<"ordinary" | "contracts", { over_1: number }>;
  const {
    that_lend: lenders,
    all_15: anywhere,
    pools: counts,
  } = json("packages/census/depositors/results.json") as {
    that_lend: Sizes;
    all_15: Sizes;
    pools: (Sizes & { pool: string; lends: boolean; largest_pct: number })[];
  };
  const overOne = (s: Sizes) => (s.ordinary.over_1 + s.contracts.over_1).toLocaleString("en-US"),
    at = (name: string) => counts.find((p) => p.pool === name)!;
  if (counts.filter((p) => p.lends).length !== 2)
    throw new Error(
      "our pages count the lenders of two pools, and packages/census/depositors/results.json says otherwise",
    );
  const grid = json("eval/settings/results.json") as {
    settings: number;
    region: { without_second_source: { settings: number } };
    beat_ours: { settings: number };
    rows: { february_refused: number }[];
  };
  if (grid.rows.some((r) => r.february_refused !== 3))
    throw new Error("our pages say that every setting refuses February, and eval/settings/results.json says otherwise");
  const next = all.filter((p) => p.opened >= "2026-01-01" && p.group !== "Precept") as unknown as {
    name: string;
    opened: string;
    now: { supplied_usd: number };
  }[];
  if (next.length !== 4)
    throw new Error(`README.md says that four such pools opened in 2026, and it is ${next.length}`);
  const rule = (
      study() as {
        real_loans: {
          windows: Record<string, Record<"all" | "loans", { asked: number; refused: number; pct: number }>>;
        };
      }
    ).real_loans.windows[95],
    over = 6; // scripts/market-facts.ts fails if the ceiling refused another number in the rehearsal
  const adapter =
    read("packages/adapter/blend-ui/app.patch")
      .split("\n")
      .filter((l) => /^\+(?!\+\+ )/.test(l)).length + 1; // and the one in package.json that names the library
  const patch = read("examples/blend-ui/lock.patch").split("\n");
  const copied = json("eval/browser-tests/real-copy.json") as { stories: number; calls: number; different: number };
  if (copied.different)
    throw new Error(
      "README.md says that Stellar's own host gave the same answers as the copy of a real pool, and eval/browser-tests/real-copy.json says otherwise",
    );
  const thefts = compute().rows,
    replayed = thefts.filter((r) => r.v.loans),
    stopped = replayed.filter((r) => r.v.answer === "refused by the jump rule");
  const [, predicted] = read("eval/big-tests/README.md").match(/^\| ([\d,]+) \| One request to the contracts/m)!; // eval/big-tests/count.ts --check adds it up from the saved lines
  const [, logEnds] = read("scripts/attack-log.ts").match(/ENDS_AT = ["'](.+?)["']/)!;
  const stops = stopsOn(
      [
        ...(read("packages/web/src/App.tsx") + read("packages/web/src/experiments/routes.tsx")).matchAll(
          /^ {2,4}(\w+): \{\s*name: /gm,
        ),
      ].map((m) => m[1]),
    ),
    steps = `${stops.length} steps, ${inWords(stops.reduce((n, s) => n + s.seconds, 0)).toLowerCase()}`;
  const seed = json("eval/browser-tests/seed-2026.json") as {
      tries: number;
      kinds: Record<string, { limit: boolean; tries: number; refused: number; got_through: number }>;
    },
    { honest, ...lies } = seed.kinds;
  const tried = (limit: boolean, k: "tries" | "got_through") =>
      Object.values(lies)
        .filter((x) => x.limit === limit)
        .reduce((n, x) => n + x[k], 0),
    n = (x: number) => x.toLocaleString("en-US");
  if (tried(false, "got_through"))
    throw new Error(
      "README.md says that none of those lies got through, and eval/browser-tests/seed-2026.json says otherwise",
    );
  const host = json("eval/browser-tests/results.json") as { cases: number; different: number };
  if (host.different)
    throw new Error(
      "README.md says that Stellar's own host gave the same answers as the browser test, and eval/browser-tests/results.json says otherwise",
    );
  const lost = (design: string) =>
    `$${((["three", "results"].flatMap((f) => json(`eval/compare/${f}.json`).runs) as { story: string; design: string; left_at_a_false_price_usd: number }[]).find((r) => r.story === "February, both sources, two hours" && r.design === design)!.left_at_a_false_price_usd / 1e6).toFixed(2)} million`;
  const feedCount = json("packages/census/readers/results.json") as {
      read: { to: string };
      readers: { awake: boolean; kind: string; companies: number }[];
    },
    readers = feedCount.readers.filter((r) => r.awake && r.kind !== "adapter"),
    pools = readers.filter((r) => r.kind === "lending pool");
  // eval/planted-bugs: `node scripts/planted-bugs/count.ts check` adds it up again from the raw results of each mistake.
  const planted = Object.entries(
    json("eval/planted-bugs/results.json") as Record<
      string,
      Record<"planted" | "did_not_compile" | "not_in_this_build" | "noticed" | "same" | "missed" | "hung", number>
    >,
  )
    .filter(([name]) => !name.startsWith("js-"))
    .map(([, r]) => r);
  const plantedSum = (
    k: "planted" | "did_not_compile" | "not_in_this_build" | "noticed" | "same" | "missed" | "hung",
  ) => planted.reduce((n, r) => n + r[k], 0);
  if (plantedSum("missed") || plantedSum("hung"))
    throw new Error(
      "README.md says that the tests caught every planted mistake but the proven ones, and eval/planted-bugs/results.json says otherwise",
    );
  const soon = all.filter((p) => Date.parse(p.opened) - Date.parse(p.writes[0].time) <= 90 * 60_000).length;
  return [
    `${pools.filter((r) => r.companies === 1).length} of ${pools.length} awake lending pools`,
    `${soon} of the ${all.length} opened pools were open`,
    "within 90 minutes",
    HOLDS,
    `${readers.length} awake`,
    `${readers.filter((r) => r.companies === 1).length} on one company's (${day(feedCount.read.to)})`,
    `lost ${lost("majority feed")} with such a feed and ${lost("door")} with the lock`,
    `${n(seed.tries)} random tries`,
    `none of ${n(tried(false, "tries"))} lies`,
    `${n(tried(true, "got_through"))} of ${n(tried(true, "tries"))} did`,
    `refused ${n(honest.refused)} of ${n(honest.tries)} honest loans`,
    `${n(host.cases)} random cases`,
    ...marketFacts(),
    `no install, ${steps} of waiting`,
    `in ${steps} of waiting`,
    ...stops.filter((s) => ["proof", "copy"].includes(s.id)).map((s) => inWords(s.seconds)),
    day(starts.first_bad_round.ts * 1000),
    `three loans in ${loan3 - loan1} seconds`,
    `${Math.floor((onIce - starts.first_bad_round.ts - loan3) / 60)} minutes after the last`,
    `within ${loan1 - 1} seconds blocks all three loans, ${million(borrowed)}`,
    // README.md, "The problem": the first bad round of February, the price the pool's adapter refused once and then let through, and the price before it.
    ...((t: { detail: { price: number; baseline: number } }) => [
      `${t.detail.price.toFixed(2)} for USTRY, a token that traded at about ${t.detail.baseline.toFixed(3)}`,
    ])(
      json("eval/replay-yieldblox.json").with_firebreak_at_0_s.find(
        (e: { kind: string; ledger: number }) => e.kind === "trigger" && e.ledger === starts.first_bad_round.ledger,
      ),
    ),
    `From ${loan3} seconds on it blocks none`,
    `${loan1} seconds before the first of the three loans`,
    `${sum("attacker_won")} of ${sum("rounds")}`,
    `${judged.loans} real loans`,
    `${flash.fully_repaid_in_the_same_transaction} were repaid in the same transaction`,
    `${unjudged} of the ${blent.length} plain loans at YieldBlent, whose price contract always answers 1 for USDC`,
    `${[...read("eval/model-runs/run-2-native.txt").matchAll(/ (\d+) calls, no difference/g)].reduce((n, [, calls]) => n + Number(calls), 0).toLocaleString("en-US")} more`,
    `all ${users.reduce((n, r) => n + r.calls, 0).toLocaleString("en-US")} calls were answered`,
    `lent ${dollars(users.reduce((n, r) => n + r.episodes.reduce((m, e) => m + e.short_usd, 0), 0))} that nothing covered`,
    `${flash.fully_repaid_in_the_same_transaction} of the ${judged.loans} were repaid in the same transaction`,
    `${new Date(from).getUTCDate()} to ${day(to)}`,
    `passed ${judged.allowed}. The other ${judged["can't be judged"]} it could not judge`,
    `the losses of ${paid.lenders} accounts`,
    `below $${Math.round(paid.median_usd)}`,
    `${paid.largest_pct_of_money}% of the money. Another ${paid.too_small_to_be_paid} accounts`,
    `${paid.contracts} of the ${paid.lenders} are contracts`,
    `On ${day(counted)} at most ${again.lend_again} of the ${paid.lenders}, or ${again.lend_again_pct}%`,
    `${again.lend_today} have $1 or more in any of the 15 opened pools, ${again.only_in_yieldblox} of them only in YieldBlox`,
    `${again.lend_again} is an upper limit`,
    `${overOne(lenders)} accounts have deposits of more than $1`,
    `${lenders.contracts.over_1} of them are contracts`,
    `${Math.round(at("FixedV2.1").largest_pct)}% of the deposits in the larger pool`,
    `In all 15 opened pools it is ${overOne(anywhere)} accounts, but ${overOne(at("FixedV2"))} of those are in Fixed V2`,
    `${grid.settings} settings`,
    `${grid.region.without_second_source.settings} pass as many real loans as ours`,
    `${grid.beat_ours.settings} did better than ours there`,
    `Until ${day(logEnds)}`,
    `Of ${over + rule.loans.asked} real ones`,
    `Of ${over + rule.loans.asked} real loans`,
    `a ceiling of ${share}`,
    `${testCalls()} test calls`,
    ...tested(),
    `about 0.02 US cents more`,
    `it refuses ${over + rule.loans.refused}`,
    `the worst-price rule refused ${rule.loans.refused} of the ${rule.loans.asked} that the hourly ceiling let through`,
    `The ceiling refused ${over} others`,
    `Of ${over + rule.loans.asked} real loans that stayed open`,
    `That check refused ${rule.loans.pct}% of what it saw, and our target was ${share}`,
    `among ${rule.loans.asked} new loans`,
    `${rule.all.refused} of ${rule.all.asked} real requests`,
    "last 20 prices",
    `borrow ${numbers()[1].number} from one pool on Stellar`,
    "a collateral factor of 100%",
    ...[
      json("packages/census/demand/demand-2026-12-28.fit.json").now.supplied_usd,
      next.reduce((n, p) => n + p.now.supplied_usd, 0),
      next.find((p) => p.name === "FixedV2.1")!.now.supplied_usd,
    ].map((usd) => `$${(Math.floor(usd / 1e5) / 10).toFixed(1)} million`),
    "Budgeted $8,000 for a stop",
    "of $75,000 from the same fund",
    "four pools that opened in 2026",
    "29 November 2026",
    "the Feb 2026 YieldBlox exploit",
    `At ${share} of what lenders had`,
    `refused ${ceiling.requests} of ${requests}`,
    signatures,
    `${xlm}% of the XLM`,
    `${Math.floor((later.to_ts - earlier.from_ts) / (365.25 * 7200))} months`,
    `${young.length} of the ${all.length} opened in 2026`,
    `${young.filter((p) => p.opened >= "2026-09-30").length} of them since 30 September`,
    `${other} of the ${young.length} run a fork's own code`,
    `Of the ${all.length} opened pools we found, ${young.length} opened in 2026, ${ran("Precept")} of them on Precept's code`,
    `${ran("BLNT V3")} run BLNT's, and ${ran("Precept")} run Precept's`,
    `in ${all.filter((p) => p.group === "Precept").length} of the ${all.length} pools`,
    `Since ${day(off.map((w) => w.time).sort()[0])} new loans were switched off ${off.length} times`,
    `${by("admin")} times by a pool`,
    `${by("rule")} times by Blend`,
    `${small} of the ${off.length} were on pools that hold less than $1,000 today`,
    `${calls("Every kind of request, alone and in every pair", true)} systematic`,
    `${calls("Random calls by five people", false)} random calls`,
    `wanted at least ${worst.story!.min_history} earlier prices, today it wants ${(worst.policy as { min_history: number }).min_history}`,
    `${found - twice} findings`,
    `fixed ${fixed} and left ${left - twice}`,
    `${read("CLAIMS.md").match(/(\d+) checks, 0 failed/)![1]} ok, 0 failed`,
    `Of the ${rounds.length.toLocaleString("en-US")} rounds until ${utc(new Date(watched * 1000).toISOString())}, we saw ${rounds.filter((r) => !r.backfilled).length} live`,
    `${patch.filter((l) => /^\+(?!\+\+ )/.test(l)).length} lines in ${patch.filter((l) => l.startsWith("diff --git")).length} files`,
    `${replayed.length} of the ${thefts.length} largest have prices to replay`,
    `refuses ${stopped.length}, ${stopped.filter((r) => !r.v.loans!.every((l) => l.refused)).length} of them only in part, and lets ${replayed.length - stopped.length} through`,
    `${predicted} simulated loan requests`,
    `had already sent ${read("docs/img/inside-light.svg").match(/The pool sends ([\d.]+ XLM)/)![1]}`,
    `Of the ${plantedSum("planted") - plantedSum("did_not_compile") - plantedSum("not_in_this_build")} that compiled, our tests caught ${plantedSum("noticed")}`,
    `the other ${plantedSum("same")} change nothing`,
    ...((d: Record<"planted" | "did_not_compile" | "noticed" | "not_in_this_build", number>) => [
      `the earlier lock compiles ${d.noticed} of the ${d.planted - d.did_not_compile} in the locks' code, the ${d.not_in_this_build} others`,
    ])(json("eval/planted-bugs/results.json").door),
    `${copied.stories} stories with ${copied.calls} calls`,
    `${adapter} added lines`,
    `library of ${read("packages/adapter/src/index.ts").trimEnd().split("\n").length} lines`,
    // What the two pools that lend today hold, rebuilt offline by `npm run verify` in packages/census. Counts once a page carries the line.
    ...((d: { total_usd: number; ledger: number }) =>
      PAGES.some((p) => read(p).includes(`ledger ${d.ledger}`))
        ? [`$${Math.round(d.total_usd).toLocaleString("en-US")}`, `ledger ${d.ledger}`]
        : [])(json("packages/census/dollars/dollars-2026-12-29.json")),
    // How Blend's pools get their prices, counts only: node eval/census/run.ts writes eval/census/result.json.
    ...((r: { ledger: number; pools: number; collateral_assets: number; assets_by_setup: Record<string, number> }) =>
      ((a) => [
        `at ledger ${r.ledger}: ${r.pools} pools from Blend's pool factories, with ${r.collateral_assets} collateral assets`,
        `${a["one oracle, a price-jump limit"]} of the assets sit behind one oracle with a price-jump limit`,
        `${a["one oracle, no price-jump limit"]} behind one oracle with no limit`,
        `${a["two oracles"]} behind two oracles`,
        `the other ${r.collateral_assets - a["one oracle, a price-jump limit"] - a["one oracle, no price-jump limit"] - a["two oracles"]} have a fixed price`,
      ])(r.assets_by_setup))(json("eval/census/result.json")),
    // Not in a file of ours. Checked by hand, and each has its link or command and its row in CLAIMS.md.
    "514 payments",
    "27 February 2026",
    "59,619,554.85 XLM",
    "982,541.44 USDC",
    "13,323.03 EURC",
    "59,329,560.1 XLM",
    "22 December 2026",
    "24 December 2026",
    "$120,000",
    "$42,500",
    "July 2026",
    "9 November 2026",
    "network, 28 Dec 2026",
    "sped up 8 times",
    "28 December, 08:36 UTC",
    "4 November",
    "10 November 2026",
    "27 December 2026",
    "15 December 2026, 22:51 UTC",
    "at most 2% for each minute of the feed's timeframe, 10% a round on its 5-minute feeds",
    "after 10 to 20 minutes",
    "all 69 rounds",
    "all 83 tests pass",
    "all 61 mistakes",
    '"0 failed"',
    "22 calls: 15 by the owner, 1 by whoever pays the insurance, 6 that anyone may send",
    "22. Anyone: update_status",
    // The night run, ci 52296674900, adds up its jobs' files: node scripts/worst-price-night.ts all 14 <folder>
    "14 jobs made 22,417,075 random calls on 3,698 seeds",
    "63,660 debts",
    "worst-price-night.ts all 14",
    // The live forward test, eval/forward/result.json: node scripts/forward-score.ts
    ...((f: {
      hours: number;
      rounds: { possible: number; live: number };
      prices: { live: { judged: number } };
      alarms: unknown[];
    }) => [
      `${f.hours} hours on live prices: ${f.rounds.live.toLocaleString("en-US")} of ${f.rounds.possible.toLocaleString("en-US")} rounds, ${f.prices.live.judged.toLocaleString("en-US")} prices judged, ${f.alarms.length} alarms`,
    ])(json("eval/forward/result.json")),
    // The mainnet replay, eval/mainnet-replay/results.json: node eval/mainnet-replay/replay.ts
    "an honest price at 11 of 88,958 rounds (0.012%)",
    ...((n: { hours: number; share_pct: number; longest_minutes: number }) => [
      `no fresh round for ${n.hours} hours, ${n.share_pct}% of the time`,
      `${n.share_pct}% of the time, longest ${n.longest_minutes} minutes`,
    ])(json("eval/mainnet-replay/results.json").every_day.no_fresh_price),
    // The earlier lock's code on a copy of mainnet state: .github/workflows/mainnet-copy.yml, run 52501220335 prints the ledger.
    "ledger 66249727",
    "3e0ff529",
    // Lock v3's code on a copy of mainnet state, beside the earlier lock: the same workflow, run 52515280334 prints the ledger.
    "ledger 66250751",
    "5b65c0b3",
    "CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z",
    // Real mainnet requests replayed in the same test ledger, without the lock: cargo test -p firebreak-replay-lab --test mainnet_fidelity writes eval/mainnet-copy/fidelity.json.
    ...((f: { requests: number; replayed: number; same_as_mainnet: number; left_out: number }) => [
      `replays ${f.same_as_mainnet} of ${f.replayed} real mainnet requests`,
      `${f.left_out} of the first ${f.requests} are left out`,
    ])(json("eval/mainnet-copy/fidelity.json")),
    // Coverage of the contract tests: .github/workflows/evidence-coverage.yml, run 52706071710 on main prints the table.
    "98.6% of lock v3's lines and 97.7% of its regions",
    "CI fails under 96.6%",
    // docs/FIRST-MARKET.md, "Users": nobody outside the team uses it.
    "0 outside users",
    // The owner as a multisig account: node scripts/multisig-owner.ts writes deployments/testnet-multisig-owner.json.
    ...((m: { signers: string[]; thresholds: { med: number } }) => [
      `belongs to a ${m.thresholds.med}-of-${m.signers.length} multisig account`,
    ])(json("deployments/testnet-multisig-owner.json").multisig),
    // The owner as a delay contract: node scripts/owner-delay.ts writes deployments/testnet-owner-delay.json.
    ...((o: { delay_seconds: number; multisig: { signers: string[]; thresholds: { med: number } } }) => [
      `whose admin is a ${o.multisig.thresholds.med}-of-${o.multisig.signers.length} multisig account`,
      `The delay is ${o.delay_seconds} s here, a test value`,
    ])(json("deployments/testnet-owner-delay.json")),
    "Node 22.18",
    "15 s",
    "100 s",
    "40 more for the install",
    "2 to 3 minutes",
    "2 minutes there",
    "1 s",
    "2 s once built",
    // Lock v3's build: gh attestation verify deployments/wasm/firebreak_door_v3.wasm --repo Dakshhhhh-ops/firebreak names this commit, run 52482353253.
    "firebreak_door_v3.wasm",
    "7f3cb44",
    "v3",
    // The planted mistakes on the code v3 changed: run 52482386638, eval/planted-bugs/v3/lib.diff.
    "it planted 23 more: 1 did not compile, and our tests caught all 22",
    "v3.diff",
    // The same false price N times, JUDGE.md and README: tests the_same_false_price_n_times_in_a_row(_at_the_yieldblox_pool) and a_climb_to_100_times_that_the_jump_check_never_refuses, printed by ci 52680232324.
    "the YieldBlox pool's setup paid at N=2, lock v3 at N=20 when both sources lie",
    "The February lie, 100 times the price",
    "price adapter's 10% check | N=2 |",
    "N=20, 95 minutes after the first",
    "refused at every N up to 60",
    "need about 54 hours to walk the price up to 100 times",
    // The top line of limits says what HOLDS says, in short.
    "a lie that lasts 95 minutes",
    // The crash test in contracts/firebreak-door/src/test/blend.rs, and the wait in docs/DOOR.md.
    "falls 20% in one round",
    "50 minutes after the first round",
    // docs/MORE.md, "Borrowers in a false crash": scripts/borrower-crash.ts writes the record; the worst case is quoted from CLAIMS.md as it stands.
    ...((r: {
      prices: { normal: number; crash: number };
      borrower_collateral: { plain: { before: string; after_fill: string } };
    }) => [
      `say XLM fell ${Math.round((1 - r.prices.crash / r.prices.normal) * 100)}%`,
      `took ${Math.round((1 - Number(r.borrower_collateral.plain.after_fill) / Number(r.borrower_collateral.plain.before)) * 100)}% of the borrower's XLM`,
    ])(json("deployments/testnet-borrower-crash.json")),
    // The judge box: node demo.ts writes deployments/testnet-demo-run.json, its result line and how long it ran.
    ...((d: { result: string; started_at: string; finished_at: string }) => [
      d.result,
      `about ${Math.round((Date.parse(d.finished_at) - Date.parse(d.started_at)) / 1000)} s on testnet`,
    ])(json("deployments/testnet-demo-run.json")),
    // docs/BLEND-HASHES.md: the rows node scripts/blend-hashes.ts reads, counted offline from the same records; the script says whether each is the same.
    ((ids: string[]) => `${ids.length} rows, ${new Set(ids).size} contracts`)([
      ...Object.values(BLEND.ids),
      ...readdirSync("deployments")
        .filter((f) => f.endsWith(".json") && !SKIP_FILES.includes(f))
        .flatMap((f) => collect(f, json(`deployments/${f}`)).map((r) => r.id)),
    ]),
    read("CLAIMS.md").match(
      /The lock paid no loan, but \*\*\$[\d,]+ left through a false liquidation\*\* in the worst case/,
    )![0],
    // README.md: the factory of the borrower-crash pools, and Reflector's translator, by the first characters of their ids.
    `our copy of Blend's factory (\`${json("deployments/testnet-borrower-crash.json").contracts.pool_factory.slice(0, 8)}…\`)`,
    `our adapter contract (\`${json("deployments/testnet-reflector.json").contracts.reflector_xlm.id.slice(0, 8)}…\`,`,
    // The memory feed's limit, from its contract: highest over lowest in the window of 20 rounds.
    ...((p) => [`over ${p}% in about 95 minutes`, `over ${p}% silences`, `under ${p}%,`])(
      +read("contracts/firebreak-feed/src/lib.rs").match(/MAX_SPREAD_PCT: i128 = (\d+);/)![1] - 100,
    ),
  ];
}
/** Without the blocks that this script writes. They are compared as a whole. */
const prose = (page: string) =>
  page.replace(/<!-- (attack|live|pools|pair|numbers|top|build|read|scope):start[^]*?\1:end -->/g, "");
function wrongNumbers(pages: string): string[] {
  // Names, links and the numbers of steps are not claims about a number.
  let text = prose(pages).replace(/<!--[^]*?-->|\]\([^)]*\)|<img[^>]*>|^\| \d \||^\d\. |v2\.1/gm, " ");
  const claims = read("CLAIMS.md") + read("docs/archive/EARLIER-LOCKS.md"),
    problems: string[] = [];
  // The longest one first, so that a short one can't bite a piece out of it.
  for (const fact of facts().sort((a, b) => b.length - a.length)) {
    if (!text.includes(fact)) problems.push(`no page says "${fact}", which is what its source says now`);
    if (!fact.match(/[$\d][\d.,/:]*(?<=\d)[%M]?/g)!.every((n) => claims.includes(n)))
      problems.push(`CLAIMS.md has no row for "${fact}"`);
    text = text.replaceAll(fact, " ");
  }
  return [
    ...problems,
    ...(text.match(/\S*\d\S*/g) ?? []).map(
      (n) => `${n} is in ${[...PAGES, ...PARTS].join(" or ")}, and scripts/proof-table.ts knows no source for it`,
    ),
  ];
}

// ---- the links between our pages
/** The names that GitHub gives to the headings of a page. */
function headings(page: string): Set<string> {
  const names = new Set<string>();
  for (const [, title] of page.replace(/^```[^]*?^```/gm, "").matchAll(/^#{1,6} (.+)$/gm)) {
    const name = title
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .toLowerCase()
      .replace(/[^\p{L}\p{N} _-]/gu, "")
      .replaceAll(" ", "-");
    let free = name;
    for (let n = 1; names.has(free); n++) free = `${name}-${n}`;
    names.add(free);
  }
  return names;
}
function deadLinks(path: string, page: string): string[] {
  const links = [
    ...page.replace(/^```[^]*?^```|`[^`\n]*`/gm, "").matchAll(/\]\(([^)\s]+)\)|(?:src|srcset|href)="([^"]+)"/g),
  ]
    .map((m) => m[1] ?? m[2])
    .filter((l) => !/^[a-z]+:/.test(l));
  return links
    .filter((link) => {
      const [file, heading] = decodeURIComponent(link).split("#"),
        target = file ? posix.join(posix.dirname(path), file) : path;
      return !existsSync(target) || (heading && target.endsWith(".md") && !headings(read(target)).has(heading));
    })
    .map((link) => `${path}: ${link} leads nowhere`);
}

/** Two pages are lists: contracts/firebreak-door/README.md names the test behind each rule, scripts/README.md has every script. */
function gaps(lock: string, scripts: string): string[] {
  const code = ["contracts/firebreak-door/src", "crates/firebreak-proofs/src"]
    .flatMap((dir) =>
      readdirSync(dir, { recursive: true, encoding: "utf8" })
        .filter((f) => f.endsWith(".rs"))
        .map((f) => read(`${dir}/${f}`)),
    )
    .join("\n");
  const tests = [...lock.matchAll(/`([a-z0-9]+(?:_[a-z0-9]+){3,})`/g)]
    .map((m) => m[1]!)
    .filter((name) => !code.includes(`fn ${name}(`));
  const files = readdirSync("scripts").filter(
    (f) => !["README.md", "package.json", "node_modules"].includes(f) && !scripts.includes(`](${f})`),
  );
  return [
    ...tests.map((name) => `contracts/firebreak-door/README.md names the test ${name}, and there is none`),
    ...files.map((f) => `scripts/README.md does not say what ${f} is for`),
  ];
}

// ---- write or check
function fill(text: string, name: string, lines: string[]): string {
  const start = `<!-- ${name}:start (scripts/proof-table.ts) -->`,
    end = `<!-- ${name}:end -->`;
  const from = text.indexOf(start),
    to = text.indexOf(end);
  if (from < 0 || to < from) throw new Error(`no ${name} markers`);
  return text.slice(0, from) + [start, ...lines, end].join("\n") + text.slice(to + end.length);
}
/** The pair in one line, for docs/MORE.md and docs/JUDGE-MORE.md. */
const topBlock = () => {
  const p = v3Pair();
  return [
    `Every price source lied to two equal test pools in the same second. The pool that only compares its two sources [paid](${p.paid}); the pool with lock v3, the current version, [refused](${p.failed}). The lock refuses in one of two ways. A loan not covered at the worst recent price fails, and nothing moves (error #8, as here). A price that jumped, is too old or has no second source that agrees is refused inside a transaction that succeeds, answers \`Refused\` (\`Abnormal\`) and lends nothing.`,
  ];
};
/** The pair alone, for the README's first screen; topBlock's whole text is in docs/MORE.md. */
const shortTop = () => {
  const p = v3Pair();
  return [
    `Every price source lied to two equal test pools in the same second: the pool that only compares its two sources [paid](${p.paid}), the pool with lock v3 [refused](${p.failed}). [Every transaction of that run](CLAIMS.md#the-lock).`,
  ];
};
/** Which build is deployed, below the proof in README.md, so the first screen keeps one line of proof. */
const buildBlock = () => {
  const lock = v3.contracts.new_lock,
    before = (worst.contracts as Record<string, { id: string }>).new_lock;
  return [
    `The deployed lock is v3, the current default build: [\`${lock.id}\`](${EXPLORER}/contract/${lock.id}), [built again byte for byte](https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52482353253) on Linux ([record](deployments/testnet-lock-v3.json)). The 28 December lock [\`${before.id}\`](${EXPLORER}/contract/${before.id}): earlier lock, still running.`,
  ];
};
/** What to read first in JUDGE.md, and what the rest of the files are, counted from git. */
const readBlock = () => {
  const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).trim().split("\n"),
    under = (dir: string) => tracked.filter((f) => f.startsWith(dir)).length;
  const copies = readdirSync("deployments/evidence")
    .filter((f) => f.endsWith(".jsonl"))
    .reduce((n, f) => n + read(`deployments/evidence/${f}`).trimEnd().split("\n").length, 0);
  const contracts = read("CORE.md")
    .split("## The other contracts")[0]!
    .match(/^\| \[contracts\//gm)!.length;
  return [
    `**The product is ${contracts} contracts and the library two of them share ([CORE.md](CORE.md)); the other folders in contracts/ are not the product. What to read, 6 of the repo's ${tracked.length} files:**`,
    "",
    "1. [README.md](README.md): what it is, how to run it, where it loses",
    "2. [CLAIMS.md](CLAIMS.md): each claim with the link or command that proves it",
    "3. [contracts/firebreak-door/src/lib.rs](contracts/firebreak-door/src/lib.rs): the lock",
    "4. [contracts/owner-delay/src/lib.rs](contracts/owner-delay/src/lib.rs): the contract that makes the owner's changes wait",
    "5. [eval/mainnet-replay/replay.ts](eval/mainnet-replay/replay.ts): the replay on real mainnet prices, read-only",
    "6. [docs/ADOPT.md](docs/ADOPT.md): what a pool's owner does and pays, and what breaks for each caller",
    "",
    `The rest: the website (${under("packages/web/")} files), the evidence (${under("eval/")} files in eval/, and ${copies} saved copies of test-network transactions in deployments/evidence/), the other contracts and tools, and ${under(".github/workflows/")} GitHub workflows that check it again.`,
  ];
};
/** The product's contracts for an auditor: source lines outside the tests, counted like `wc -l`, and the sha256 of each deployed file, which its testnet record must name. */
const scopeBlock = () => {
  const lines = (dir: string) =>
    readdirSync(`${dir}/src`, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".rs") && !/^test/.test(f))
      .reduce((n, f) => n + (read(`${dir}/src/${f}`).match(/\n/g) ?? []).length, 0);
  const wasm = (file: string, record: string) => {
    const hash = createHash("sha256")
      .update(readFileSync(`deployments/wasm/${file}`))
      .digest("hex");
    if (!read(`deployments/${record}`).includes(hash))
      throw new Error(`deployments/${record} does not name ${file}, sha256 ${hash}`);
    return `\`${hash}\` ([${file}](deployments/wasm/${file}), [record](deployments/${record}))`;
  };
  const row = (dir: string, what: string, code: string) =>
    `| [${dir.split("/")[1]}](${dir}/src/lib.rs) | ${what} | ${lines(dir)} | ${code} |`;
  return [
    "| Contract | What it is | Source lines, tests left out | Deployed file on testnet, sha256 |",
    "|---|---|---|---|",
    row("contracts/firebreak-door", "The lock, v3", wasm("firebreak_door_v3.wasm", "testnet-lock-v3.json")),
    row(
      "contracts/firebreak-policy",
      "The policy engine, which the lock asks whether a price is normal",
      wasm("firebreak_policy.wasm", "testnet-lock-v3.json"),
    ),
    row("contracts/firebreak-core", "A library inside both: the price rule and its math", "built into the two above"),
    row(
      "contracts/owner-delay",
      "Optional: the owner that makes changes wait, version 4",
      wasm("firebreak_owner_delay_v4.wasm", "testnet-owner-delay-v4.json"),
    ),
  ];
};
/** docs/MORE.md holds the blocks that left the README: their links start from docs/. */
const inDocs = (lines: string[]) =>
  lines.map((l) => l.replace(/\]\((?![a-z]+:|#)([^)\s]+)\)/g, (_, to: string) => `](${posix.relative("docs", to)})`));
const readme = read("README.md"),
  attack = attackBlocks(door);
const files: Record<string, string> = {
  "README.md": fill(fill(readme, "top", shortTop()), "read", readBlock()),
  "docs/MORE.md": fill(
    fill(
      fill(fill(read("docs/MORE.md"), "top", inDocs(topBlock())), "numbers", inDocs(numbersBlock())),
      "build",
      inDocs(buildBlock()),
    ),
    "pair",
    inDocs(pairBlock(true)),
  ),
  "JUDGE.md": fill(fill(read("JUDGE.md"), "read", readBlock()), "scope", scopeBlock()),
  "docs/JUDGE-MORE.md": fill(fill(read("docs/JUDGE-MORE.md"), "pair", pairBlock(false)), "top", inDocs(topBlock())),
  "eval/numbers.json": `${JSON.stringify(numbers(), null, 2)}\n`,
  ...Object.fromEntries(still().map((n, i) => [`docs/img/number-${i + 1}.svg`, numberPicture(n)])),
  "docs/WHO-NEEDS-IT.md": fill(fill(read("docs/WHO-NEEDS-IT.md"), "pools", poolsTable()), "live", liveBlock()),
  "docs/PROOF.md": fill(
    fill(
      fill(fill(fill(read("docs/PROOF.md"), "attack", attack.picture), "loans", attack.loans), "proof", proof),
      "twins",
      twinsBlock(record.twins),
    ),
    "door",
    doorBlock(door),
  ),
  "docs/img/attack.svg": attackPicture(door, true),
  "docs/img/attack-still.svg": attackPicture(door, false),
};
const stale = Object.keys(files).filter((path) => !existsSync(path) || read(path) !== files[path]);
if (process.argv.includes("--check")) {
  const left = readme.match(/\b[A-Z_]*PLACEHOLDER\b|\bTODO\b/);
  if (left) throw new Error(`README.md still contains ${left[0]}`);
  if (stale.length) throw new Error(`out of date: ${stale.join(", ")}. Run node scripts/proof-table.ts`);
  const pages = [...PAGES.map(read), ...PARTS.map(checkedPart)].join("\n"),
    markdown = execFileSync("git", ["ls-files", "*.md"], { encoding: "utf8" })
      .trim()
      .split("\n")
      .filter((path) => existsSync(path));
  const wrong = [
    ...wrongNumbers(pages),
    ...markdown.flatMap((path) => deadLinks(path, read(path))),
    ...gaps(read("contracts/firebreak-door/README.md"), read("scripts/README.md")),
  ];
  if (wrong.length) throw new Error(wrong.join("\n"));
  // The one upload price on our pages: lock v3 as the mainnet dry run asked, the engine as eval/lock-costs.json has it.
  const v3 =
    json("eval/mainnet-dryrun/66250607/results.json").rows.find((r: { call: string }) => r.call === "upload lock v3")
      .fee_stroops / 1e7;
  const upload = `${(v3 + json("eval/lock-costs.json").code.find((c: { contract: string }) => c.contract === "firebreak_policy").upload).toFixed(2)} XLM`;
  const unpriced = ["docs/ADOPT.md", "docs/NEW-POOL.md", "CLAIMS.md"].filter((path) => !read(path).includes(upload));
  if (unpriced.length)
    throw new Error(`${unpriced.join(", ")} should say ${upload} for the upload, which is what its records say now`);
  // Lock v3's yearly bill, as packages/census writes it into eval/lock-bill.md.
  const [, first, later] = read("eval/lock-bill.md").match(/The first year is (\d+) XLM and a later one (\d+)\./) ?? [];
  if (!first) throw new Error("eval/lock-bill.md no longer says what the first year and a later one cost");
  const unbilled = [`${first} XLM`, `${later} XLM`].filter((x) => !read("docs/ADOPT.md").includes(x));
  if (unbilled.length)
    throw new Error(`docs/ADOPT.md should say ${unbilled.join(" and ")}, lock v3's bill in eval/lock-bill.md`);
  // The check checks itself: with one digit changed, any of the numbers must be caught, and so must a link to nowhere.
  for (const fact of facts())
    if (
      !wrongNumbers(
        prose(pages).replaceAll(
          fact,
          fact.replace(/\d/, (d) => `${(+d + 1) % 10}`),
        ),
      ).length
    )
      throw new Error(`a wrong "${fact}" would go unnoticed`);
  if (deadLinks("README.md", "[a](docs/NONE.md) [b](JUDGE.md#none) [c](JUDGE.md#judge-guide)").length !== 2)
    throw new Error("a dead link would go unnoticed");
  if (gaps("`no_such_test_in_here`", "").length < 2) throw new Error("a missing test or script would go unnoticed");
  console.log(
    `README.md, docs/PROOF.md and the picture match the recorded runs. Every number in ${PAGES.join(", ")} and in the checked parts of ${PARTS.join(" and ")} matches its source, and every link between our ${markdown.length} pages leads somewhere`,
  );
} else {
  for (const path of stale) writeFileSync(path, files[path]);
  console.log(stale.length ? `updated ${stale.join(", ")}` : "nothing to update");
}
