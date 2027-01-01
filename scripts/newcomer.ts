// A robot opens our site with a new browser, presses "Try to steal" on #/rob with the lie "Every source suddenly lies", and asks the test network if that really happened:
// the pool without a lock has to pay, the one with our lock has to refuse. Every run is written to the branch newcomer, also the failed ones.
//   node scripts/newcomer.ts visit --out <file.jsonl>                             one visit, one press, one line. Ends with code 1 if the site did not do what it says
//   node scripts/newcomer.ts count --logs <folder> [--json <file>] [--md <file>]  all runs in <folder>/logs, for the branch and for the page
// Needs no key: the site makes two throwaway keys, as for every visitor. The job is .github/workflows/evidence-newcomer.yml.
// What it uses up, for at most 2 runs an hour from 28 Dec 2026 to 5 Jan 2027, so 400 runs, against what was there on 28 Dec 2026:
//   the network's faucet: 3 new keys with 10,000 XLM each, 12 million of 13,259 million XLM
//   the pool with our lock: an honest loan of 5 XLM, 2,000 of 49,425 XLM
//   the pool without a lock: 617.49 XLM out and 1,000 back in from the page, so it grows. If the page never put anything back, the 56,767 XLM would last for 91 runs, and then the page fills the pool again
//   our offers of the collateral: 40 sUSTRY, 16,000 of 4,997,825
// The driver and the judge are those of the ten simulated visitors, scripts/ten-visitors.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Keypair, TESTNET_RPC } from "../packages/sdk/src/index.ts";
import { causeOf, type Checked, type RobotRun } from "../packages/web/src/lib/robot.ts";
import { readRuns, tableCell } from "./attack-log.ts";
import { judge } from "./ten-visitors/judge.ts";
import { CHECKPOINT, open, rob, SITE, sleep, stopped, VISITORS, words } from "./ten-visitors/visitors.ts";

/** Milliseconds for the visit. The whole job has five minutes, and it must have time left to write down a failure. */
const LIMIT = 120_000;
const HORIZON = "https://horizon-testnet.stellar.org";
const {
  values: o,
  positionals: [phase],
} = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string" },
    logs: { type: "string" },
    json: { type: "string" },
    md: { type: "string" },
    svg: { type: "string" },
  },
});

/** The two servers that the attack needs. Asked by the robot itself, without the site, so that the site's own word is not enough to blame them. Each entry says what is wrong. */
async function down(): Promise<string[]> {
  const ask = async (name: string, url: string, body?: string) => {
    try {
      const r = await fetch(url, {
        signal: AbortSignal.timeout(20_000),
        ...(body && { method: "POST", body, headers: { "content-type": "application/json" } }),
      });
      const answer = (await r.json().catch(() => null)) as {
        result?: { status?: string; latestLedgerCloseTime?: string };
        hash?: string;
      } | null;
      if (!r.ok) return `${name} answered ${r.status}`;
      if (!body) return answer?.hash ? null : `${name} gave no money`;
      const age = Date.now() / 1000 - Number(answer?.result?.latestLedgerCloseTime);
      return answer?.result?.status !== "healthy"
        ? `${name} is not healthy`
        : age > 120
          ? `${name}: no new ledger for ${Math.round(age)} seconds`
          : null;
    } catch (e) {
      return `${name}: ${words(e)}`;
    }
  };
  return (
    await Promise.all([
      ask("the test network's server", TESTNET_RPC, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getHealth" })),
      ask("the test network's faucet", `https://friendbot.stellar.org/?addr=${Keypair.random().publicKey()}`),
    ])
  ).filter((x) => x !== null);
}

/** The words that the site put into this key's purchase. The wall of thieves counts by them. */
async function markOf(key: string): Promise<string> {
  const r = await fetch(`${HORIZON}/accounts/${key}/transactions?order=asc&limit=20`, {
    signal: AbortSignal.timeout(20_000),
  });
  return (
    ((await r.json()) as { _embedded: { records: { memo?: string }[] } })._embedded.records.find((t) =>
      t.memo?.startsWith("rob "),
    )?.memo ?? "no mark"
  );
}

async function visit(): Promise<RobotRun> {
  const start = Date.now(),
    v = VISITORS[0],
    log = { console: [] as string[], failed: [] as string[] };
  const run: RobotRun = {
    at: new Date(start).toISOString(),
    ok: false,
    why: "",
    seconds: 0,
    open: null,
    locked: null,
    site: "unknown",
    job: process.env.JOB ?? null,
  };
  const { browser, page } = await open(v, log);
  let late = false,
    met = false,
    proven = false,
    said = "";
  const stumbled = new Set<string>(),
    needed = [new URL(TESTNET_RPC).host, "friendbot.stellar.org"];
  const stumble = (url: string, what: string) => {
    const { host } = new URL(url);
    if (!met && !late && needed.includes(host)) stumbled.add(`${host} ${what}`);
  };
  page.on("response", (r) => {
    if (r.status() === 429 || r.status() >= 500) stumble(r.url(), String(r.status()));
  });
  page.on("requestfailed", (r) => {
    if (r.failure()?.errorText !== "net::ERR_ABORTED") stumble(r.url(), r.failure()?.errorText ?? "failed");
  });
  // An error in the page's own code is ours, whatever the network does.
  page.on("pageerror", () => {
    proven = true;
  });
  const limit = setTimeout(() => {
    late = true;
    void browser.close();
  }, LIMIT);
  page.on("response", (r) => {
    if (stopped(r)) {
      met = true;
      void browser.close();
    }
  });
  try {
    // "?us": the page marks these attempts as ours. It would do that for any automated browser, so this is the second reason.
    // Until the button is there, everything comes from the site itself.
    try {
      await page.goto(`${SITE}/?us#/rob`);
      await page.getByRole("radio", { name: /^Every source suddenly lies/ }).check({ timeout: 60_000 });
    } catch (e) {
      proven = true;
      throw e;
    }
    run.site = await page.evaluate(
      () =>
        document.querySelector<HTMLScriptElement>('script[src*="assets/index-"]')?.src.split("/").pop() ?? "unknown",
    );
    const p = await rob(v, page);
    run.seconds = p.seconds;
    said = p.seen?.said ?? "";
    const { outcome, why, facts } = await judge(p);
    // The test network has answered, and it contradicts the page or the lock.
    proven ||= outcome === "failure" && facts.length > 0;
    run.open = facts.find((f) => f.what === "loan at the old lock")?.hash ?? null; // the pool on the left, today without a lock
    run.locked = facts.find((f) => f.what === "loan at the new lock")?.hash ?? null;
    // The server with the marks is not one that the attack needs. If it is down, the check still counts, and the log says that the marks were not read.
    const marks = await Promise.all([...new Set(facts.map((f) => f.who))].map((k) => markOf(k).catch(() => null))),
      theirs = marks.filter((m) => m !== null && !m.startsWith("rob us "));
    proven ||= theirs.length > 0;
    run.ok = outcome === "true result" && !theirs.length;
    run.why = theirs.length
      ? `not marked as ours: ${theirs.join(", ")}`
      : marks.includes(null)
        ? `${why} The marks could not be read.`
        : why;
    // The page is still putting money back into the pool that paid.
    if (outcome === "true result") await sleep(10_000);
  } catch (e) {
    run.why = met ? CHECKPOINT : late ? `no end within ${LIMIT / 1000} seconds` : words(e);
  }
  clearTimeout(limit);
  // A browser that doesn't close must not cost the result.
  await Promise.race([browser.close(), sleep(10_000)]);
  if (!run.ok) {
    const now = await down();
    run.cause = causeOf({ proven, checkpoint: met, said, down: now, stumbled: [...stumbled] });
    run.servers = [
      now.length ? `after the visit: ${now.join(", ")}` : "both answered after the visit",
      stumbled.size ? `during the visit: ${[...stumbled].join(", ")}` : "",
    ]
      .filter(Boolean)
      .join(". ");
  }
  for (const line of [...log.console, ...log.failed]) console.log(line);
  return run;
}

const day = (at: string) => at.slice(0, 16).replace("T", " ");
const link = (hash: string | null, text: string) =>
  hash ? `[${text}](https://stellar.expert/explorer/testnet/tx/${hash})` : "no transaction";
const CAUSES = {
  site: "**failed**",
  network: "no result, the test network was down",
  host: "no result, stopped by the site's host",
  robot: "no result, the robot broke down",
  unclear: "**no result**, reason not known",
};
const page = (runs: RobotRun[]) =>
  [
    "# Does the attack on our site still work?",
    "",
    `A robot of ours opens [the site](${SITE}/#/rob) with a new browser, presses "Try to steal" with "Every source suddenly lies", and asks Stellar's test network what really happened. A run passes only if the pool without a lock paid, the pool with our lock refused, and both paid an honest loan after that. Test network, pretend money.`,
    "",
    `**${runs.filter((r) => r.ok).length} of ${runs.length} runs passed.** The others stay in the list, with the reason. After each of them the robot asks the two test servers that the attack needs by itself. Only if one of them is down it blames the test network. We start it about once an hour, but GitHub delays and skips runs.`,
    "",
    "| When, UTC | | Without a lock | With our lock | From the press to the result | |",
    "|---|---|---|---|---|---|",
    ...runs.map(
      (r) =>
        `| ${r.job ? `[${day(r.at)}](${r.job})` : day(r.at)} | ${r.ok ? "passed" : CAUSES[r.cause ?? "site"]} | ${link(r.open, "loan")} | ${link(r.locked, r.ok ? "refused" : "loan")} | ${r.seconds ? `${r.seconds} s` : ""} | ${r.ok ? "" : tableCell(`${r.why}${r.servers ? `. Test servers: ${r.servers}` : ""}`)} |`,
    ),
    "",
  ].join("\n");

if (phase === "visit" && o.out) {
  const run = await visit();
  writeFileSync(o.out, JSON.stringify(run) + "\n");
  console.log(run);
  process.exit(run.ok ? 0 : 1);
} else if (phase === "count" && o.logs) {
  const dir = join(o.logs, "logs"),
    runs = readRuns<RobotRun>(dir).sort((a, b) => b.at.localeCompare(a.at));
  const checked: Checked = {
    runs: runs.length,
    passed: runs.filter((r) => r.ok).length,
    newest: runs.slice(0, 3),
    last_passed: runs.find((r) => r.ok) ?? null,
    last_fault: runs.find((r) => !r.ok && (r.cause ?? "site") === "site") ?? null,
  };
  if (o.json) writeFileSync(o.json, JSON.stringify(checked, null, 1) + "\n");
  if (o.md) writeFileSync(o.md, page(runs));
  console.log(page(runs));
} else throw new Error("usage: newcomer.ts visit --out <file> | count --logs <folder> [--json <file>] [--md <file>]");
