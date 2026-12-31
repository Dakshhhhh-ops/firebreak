// Copies the repo's data files into src/generated and public/history, reduced to what the pages need.
// Runs before dev, test and build. A missing file becomes null, and the page then says so.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { brotliDecompressSync, gunzipSync, gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { Networks, StrKey, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { loadEvidence } from "../../../scripts/evidence.ts";
import { inside } from "../src/lib/inside.ts";
import { reducePoolLog } from "./pool-log.mjs";
import { getsThrough } from "./gets-through.mjs";
import { countRace } from "./race-counts.mjs";
import { runAll } from "../src/real/loans.ts";
import { realDays, realPool } from "./real-pool.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const out = fileURLToPath(new URL("../src/generated/", import.meta.url));
const history = fileURLToPath(new URL("../public/history/", import.meta.url));
const contracts = fileURLToPath(new URL("../public/contracts/", import.meta.url));
for (const d of [out, history]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}

// The locks with a planted mistake lie in one file, packed by scripts/browser-tests/pack-planted.ts. The site serves each one alone.
for (const [id, wasm] of Object.entries(JSON.parse(brotliDecompressSync(readFileSync(`${root}scripts/browser-tests/planted.json.br`)).toString()))) {
  writeFileSync(new URL(`../public/planted/${id}.gz`, import.meta.url), gzipSync(Buffer.from(wasm, "hex"), { level: 9 }));
}

const text = (p) => (existsSync(root + p) ? readFileSync(root + p, "utf8") : null);
function json(p) {
  const t = text(p);
  if (t === null) return null;
  try {
    return JSON.parse(t);
  } catch (e) {
    // Another process may be writing the file right now.
    console.warn(`${p} is not complete JSON, treated as missing: ${e.message}`);
    return null;
  }
}
function write(name, value) {
  writeFileSync(`${out}${name}.json`, JSON.stringify(value));
  console.log(`${name}: ${value === null ? "missing" : "ok"}`);
}

const snapshots = "packages/census/snapshots/";
const latest = existsSync(root + snapshots) ? readdirSync(root + snapshots).filter((f) => f.endsWith(".json")).sort().pop() : undefined;
const thresholds = json("eval/thresholds.json");

write("replay", json("eval/replay-yieldblox.json"));
write("results", json("eval/results.json"));
write("reference", json("eval/results-with-reference.json"));
write("etherfuse", json("eval/etherfuse-example.json"));
write("fixed", fixedExample());
write("poollog", reducePoolLog(text("eval/live-shadow-fixed-v2.1.jsonl") ?? ""));
write("risk", json("eval/risk-snapshot.json"));
write("watcher", json("eval/watcher-benchmark.json"));
write("race", countRace(json("eval/race.json")));
write("deployment", json("deployments/testnet.json"));
write("story", { ...await storyFacts(), needs: await whoNeedsIt() });
write("door", withoutBuilding("deployments/testnet-door.json"));
write("lockresults", lockResults());
write("receipts", receipts());
write("comparison", comparison());
write("choice", choice());
write("readers", readers());
write("dryrun", dryRun());
write("worst", worstRecord());
write("v3", worstRecord("deployments/testnet-lock-v3.json"));
write("liquidation", liquidationRecord());
write("ladder", ladder());
write("inside", insideLoans());
write("visitors", pairRecord("deployments/testnet-worst-visitors.json"));
write("poolsettings", json("deployments/testnet-pool-settings.json"));
write("always", pairRecord("deployments/testnet-worst-always.json"));
write("vaults", json("deployments/testnet-any-app.json"));
write("own", ownPool());
write("robruns", json("deployments/testnet-visitor-runs.json"));
write("switch", json("deployments/testnet-switch.json")?.story ?? null);
write("attacklog", json("eval/attack-log/summary.json"));
write("newlog", json("eval/worst-price-log/summary.json"));
write("census", latest ? { file: snapshots + latest, ...json(snapshots + latest) } : null);
write("thresholds", thresholds && { sha256: thresholdsSha(), calibration: thresholds.calibration, known_bias: thresholds.known_bias, policy: thresholds.policy, rule: thresholds.rule });
write("getsthrough", getsThrough(text, json));
write("shadow", reduceShadow());
write("history", packHistory());
write("plan", packPlan());
write("famous", existsSync(root + "eval/attacks-elsewhere/count.ts") ? (await import("./famous.mjs")).famous(thresholds.policy) : null);
write("incident", incident());
write("demand", demand());
write("numbers", json("eval/numbers.json"));
write("watch", watchRecord());
write("status", statusParts());
// The page "Run our tests" takes the contract files from the network. These are for when it doesn't answer.
copyFileSync(`${root}deployments/wasm/firebreak_policy.wasm`, `${contracts}engine.wasm`);
copyFileSync(`${root}vendor/blend-v2/pool.wasm`, `${contracts}pool.wasm`);
// The page with a copy of a real pool: the pool's own price and admin contracts, and our small contract in between.
const real = realPool(json, text);
write("realpool", real.copy);
const days = realDays(text, gunzipSync(readFileSync(`${root}eval/real-loans/prices-exchanges.csv.gz`)).toString());
write("realmeta", { ledger: real.copy.ledger, closed_at: real.copy.closed_at, supplied_usd: real.supplied_usd, xlm: Number(real.copy.prices.XLM) / 1e14 });
for (const [name, code] of Object.entries(real.files)) writeFileSync(`${contracts}${name}.wasm`, code);
copyFileSync(`${root}deployments/wasm/firebreak_switch.wasm`, `${contracts}switch.wasm`);
// All its real loans run here. The page gets the totals, and only the loans that the lock lets through: what the refused people did isn't on the site.
const codes = Object.fromEntries(["pool", "price", "admin", "engine", "switch", "lock"].map((n) => [n, new WebAssembly.Module(readFileSync(`${contracts}${n}.wasm`))]));
const plain = runAll(codes, real.copy, days, false), locked = runAll(codes, real.copy, days, true), no = new Set(locked.refused.map((r) => r.n)), why = (a) => locked.refused.filter((r) => r.answer === a).length;
if (why("error 2") + why("error 8") !== no.size || locked.repaidThrough !== locked.repaid) throw new Error("the page has no words for how the real loans end now");
write("realtotals", { from: days.loans[0].at, to: days.loans.at(-1).at, all: plain.all, same: plain.same, stayed: plain.stayed, repaid: plain.repaid, ceiling: why("error 2"), worst: why("error 8") });
write("realloans", { ...days, loans: days.loans.flatMap(({ tx, ...l }, n) => (no.has(n) ? [] : [l])) });

/** With the ledger of the pool without a lock: the wall of thieves counts from there. */
function pairRecord(file) {
  const record = withoutBuilding(file), deploy_open_pool = json(file)?.transactions?.deploy_open_pool;
  return record && { ...record, ...(deploy_open_pool && { transactions: { deploy_open_pool } }) };
}

/** How often pools stopped new loans. The .md is made from the .json next to it, and a test in packages/census compares the two. */
function demand() {
  const dir = "packages/census/demand/", file = existsSync(root + dir) && readdirSync(root + dir).filter((f) => f.endsWith(".md")).sort().pop();
  if (!file) return null;
  const [, pools, since] = text(dir + file).match(/status changes on (\d+) pools, from (\d{4}-\d\d-\d\d)/);
  const [, stops, admin, rule] = text(dir + file).match(/switched off (\d+) times, on \d+ pools:\*\* (\d+) times by the pool's admin, (\d+) times by/);
  return { file: dir + file, pools: +pools, since, stops: +stops, admin: +admin, rule: +rule };
}

/** What the start page needs of three records. Two of them whole were a quarter of its first download. */
async function storyFacts() {
  const deployment = json("deployments/testnet.json"), replay = json("eval/replay-yieldblox.json"), door = json("deployments/testnet-door.json"), loans = json("eval/real-loans/results.json"), rule = json("eval/worst-price/results.json")?.real_loans;
  // Loans that stayed open. The new lock has the ceiling of the old one and one more rule.
  const asked = rule?.windows["95"].loans, ceiling_refused = rule?.stopped_by_todays_lock.loans;
  const steps = door?.story?.finished_at ? door.story.steps : null;
  const lent = (...at) => steps.filter((s) => s.loan !== undefined && at.some((n) => s.tx.on === door.contracts[n].id)).reduce((n, s) => n + s.usd, 0);
  const app = text("examples/blend-ui/README.md")?.match(/\*\*(\d+) added lines .*?, in (\d+) files/), short = text("packages/adapter/README.md")?.match(/with (\d+) added lines[^]*?this library \((\d+) lines\)/), copies = json("eval/rehearsal/results.json"), ceiling = text("eval/rehearsal/README.md")?.match(/the runs with (\d+)% under `closed_status_2`/);
  const all = (f) => Object.values(copies).reduce((n, pool) => n + f(pool), 0);
  return {
    app: app && short && { lines: +app[1], files: +app[2], with_library: +short[1], library: +short[2] },
    // Every real loan on the copies of two pools, and those that the lock refused.
    copies: copies && ceiling && { ceiling_pct: +ceiling[1], ...(await import(new URL("../../../eval/real-loans/callers.ts", import.meta.url))).paidBack(["Fixed v2.1", "BLNT Fixed"]), loans: all((p) => p.as_recorded_without_the_lock), refused: all((p) => p.closed_status_2.refused.length) },
    deployment: deployment?.scenario && { scenario: { steps: deployment.scenario.steps.map(({ tx }) => ({ tx: tx && { hash: tx.hash, ledger: tx.ledger } })) } },
    replay: replay && { borrowed_usd_without_firebreak: replay.borrowed_usd_without_firebreak, starts: replay.starts },
    // The sum of the test programs' calls, as it stands in CLAIMS.md.
    calls: text("CLAIMS.md")?.match(/\*\*([\d,]+) test calls\*\*/)?.[1] ?? null,
    // The loans of eval/real-loans, put to the price rule afterwards.
    real_loans: loans && { loans: loans.total.loans, refused: loans.total.refused, unjudged: loans.total["can't be judged"], from: loans.from, to: loans.to, pools: Object.keys(loans.pool_size_usd).length },
    new_lock: asked ? { loans: ceiling_refused + asked.asked, at_ceiling: ceiling_refused, by_rule: asked.refused } : null,
    // February's loans at both pools, and the one the door paid when both of its price sources were false.
    door: steps && { without: lent("open_pool"), with: lent("door_pool", "door"), both_false: steps.find((s) => s.step.startsWith("A LOSS"))?.usd, records: door.policy.records },
  };
}

/** What wrong prices took elsewhere, and which pools the lock fits. Null until both records are there. */
async function whoNeedsIt() {
  const dir = "packages/census/demand/", script = "eval/attacks-elsewhere/count.ts", file = existsSync(root + dir) && readdirSync(root + dir).filter((f) => f.endsWith(".fit.json")).sort().pop();
  if (!file || !existsSync(root + script)) return null;
  const { count, checked } = (await import(new URL(`../../../${script}`, import.meta.url))).compute(), { read_at, pools } = json(dir + file);
  // Only totals: how many were open within 90 minutes of being created, and what the ones of 2026 hold on code that the whole lock fits.
  const opened = json(dir + file.replace(".fit", "")).pools.filter((p) => p.group !== "Scheduled").map((p) => ({ ...p, at: p.writes.find((w) => w.before === 6 && w.after !== 6).time }));
  const young = opened.filter((p) => p.at >= "2026" && p.group !== "Precept").map((p) => p.now.supplied_usd);
  return {
    opened: opened.length, soon: opened.filter((p) => Date.parse(p.at) - Date.parse(p.writes[0].time) <= 90 * 60_000).length,
    young: { pools: young.length, usd: young.reduce((n, x) => n + x, 0), largest_usd: Math.max(...young) },
    usd: count.main.usd, returned: count.main.returned_usd, protocols: count.main.protocols, cases: count.main.cases, largest: checked.all.cases, refused: checked.refused.cases, at_real_prices: checked.real_prices.refused.cases,
    supplied_usd: pools.filter((p) => p.lends).reduce((n, p) => n + p.supplied_usd, 0),
    // On Precept's code a small lock would fit, but docs/DOOR.md says what it costs the owners, and that we don't recommend it.
    read_at, pools: pools.map(({ name, lends, lock, code }) => ({ name, lends, lock: code === "Precept" && lock === "door+switch" ? "not advised" : lock })),
    // The check page offers these: every opened pool on Blend's own code, and any other that lends.
    picks: pools.filter((p) => p.code === "Blend v2" || p.lends).map(({ name, id, code }) => ({ name, id, code })),
  };
}

/** A pair of test pools, without the transactions that built them. */
function withoutBuilding(file) {
  const d = json(file);
  return d && { ...d, transactions: undefined };
}

/** For the page on which a visitor opens a pool: what all of them share, and the settings that scripts/new-pool.ts uses too. */
function ownPool() {
  const shared = json("deployments/testnet-own.json"), { pool, assets } = json("examples/new-pool.json"), sha = (p) => createHash("sha256").update(readFileSync(root + p)).digest("hex");
  if (!shared) return null;
  const { transactions: _, ...rest } = shared;
  return {
    ...rest, pool, policy: thresholds.policy,
    assets: Object.fromEntries(assets.filter((a) => ["XLM", "USDC"].includes(a.symbol)).map(({ symbol, second_prices, price_rule, hourly_ceiling, reserve }) => [symbol, { max_age: second_prices[0].max_age, price_rule, hourly_ceiling, reserve }])),
    code: { pool: sha("vendor/blend-v2/pool.wasm"), engine: sha("deployments/wasm/firebreak_policy.wasm"), feed: sha("deployments/wasm/thin_market_oracle.wasm"), lock: json("deployments/testnet-worst-visitors.json").contracts.new_lock.wasm_sha256 },
  };
}

/** The same loan at the lock without the worst-price rule and at the one with it, and the loss that is left. */
function worstRecord(file = "deployments/testnet-worst-price.json") {
  const d = json(file);
  return d?.story ? { accounts: d.accounts, asset: d.asset, contracts: d.contracts, loans: d.loans, collateral: d.collateral, prices: d.prices, story: { finished_at: d.story.finished_at, steps: d.story.steps.filter((s) => s.attack || s.pool === "both" || /^(A LOSS|An honest loan)/.test(s.step)) } } : null;
}

/** The steps inside each recorded loan at one of our locks, from what the network kept of it. Loans that went another way than the pages can show are left out, and so are those that the first version paid: it didn't look at the lowest price. */
function insideLoans() {
  const door = json("deployments/testnet-door.json"), worst = json("deployments/testnet-worst-price.json"), saved = loadEvidence(`${root}deployments/evidence`);
  const of = (d, lock, pool, token) => [...(d?.story?.steps ?? []), ...(d?.headline ? [{ tx: d.headline.refused }] : [])].filter((s) => s.tx?.on === d.contracts[lock].id && saved.has(s.tx.hash)).map(({ tx: { hash } }) => {
    const id = (n) => d.contracts[n].id, events = saved.get(hash).diagnosticEventsXdr.map((e) => xdr.DiagnosticEvent.fromXDR(e, "base64"));
    return [hash, inside(events, { lock: id(lock), pool: id(pool), collateral: id("collateral"), token: id(token) })];
  });
  return Object.fromEntries([...of(door, "door", "door_pool", "token_usdc").filter(([, s]) => s?.end === "shut"), ...of(worst, "new_lock", "new_pool", "token_xlm")].filter(([, s]) => s));
}

/** The recorded rungs of the ladder on the page "Try to steal": lock v3's story, and its copy in front of Reflector's feed for one lying source. `by`: the contract that reported a failed one's error, from the saved evidence. Null without both records. */
function ladder() {
  const v3 = json("deployments/testnet-lock-v3.json"), copy = json("deployments/testnet-reflector-lock-v3.json"), stale = json("deployments/testnet-lock-v3-stale.json"), saved = loadEvidence(`${root}deployments/evidence`);
  if (!v3?.story || !copy?.runs) return null;
  // The oldest error event with the code the call failed with: every caller repeats it on its way up. shortcut: src/lib/errors.ts `reported` also follows errors that a caller caught; node can't load that file, use it once it can.
  const by = (hash, code) => {
    const found = (saved.get(hash)?.diagnosticEventsXdr ?? []).map((x) => xdr.DiagnosticEvent.fromXDR(x, "base64").event).find((e) => {
      const [name, value] = e.body.v0.topics;
      return name?.type === "scvSymbol" && String(name.sym) === "error" && value?.type === "scvError" && value.error.type === "sceContract" && value.error.contractCode === code;
    });
    return found?.contractId ? StrKey.encodeContract(found.contractId.value) : null;
  };
  const step = (pool, start) => {
    const s = v3.story.steps.findLast((s) => s.pool === pool && s.step.startsWith(start));
    return s && { step: s.step, expected: s.expected, answer: s.answer, got: s.got ?? null, past: s.past ?? null, hash: s.tx.hash, ok: s.tx.ok, at: s.tx.closed_at, by: s.tx.ok ? s.tx.on : by(s.tx.hash, Number(/^contract #(\d+)$/.exec(s.answer)?.[1])) };
  };
  const one = copy.runs[0].loans.find((l) => l.label === "refused"), c = v3.contracts;
  return {
    lock: c.new_lock.id, pool: c.new_pool.id, feed: c.feed_a.id, feed_b: c.feed_b.id, collateral: c.collateral.id, token: c.token_xlm.id, borrower: v3.accounts.deployer,
    pledge: v3.collateral, amount: v3.loans[0].amount, small: v3.small_loan, max_age: v3.policy.max_age,
    both: step("new", "THE ATTACK"), held: step("new", "A LOSS"), ceiling: step("new", "The same loan once more"), honest: step("new", "An honest loan"),
    one: one && { answer: one.answer, hash: one.tx, ok: one.ok, lock: copy.contracts.lock.id, first: copy.contracts.reflector_xlm.id },
    stale: stale && { step: stale.step, answer: stale.answer, hash: stale.tx.hash, ok: stale.tx.ok, at: stale.tx.closed_at },
  };
}

/** The two liquidation fills at lock v3, with what the page needs to judge them. Null without the record. */
function liquidationRecord() {
  const r = json("deployments/testnet-liquidation-v3.json");
  if (!r?.passed || !r.refused) return null;
  const { lock, pool, collateral } = r.contracts, keep = ({ step, answer, tx }) => ({ step, answer, tx: { hash: tx.hash, ledger: tx.ledger, ok: tx.ok } });
  return { contracts: { lock, pool, collateral }, prices: r.prices, wallets: r.wallets, passed: keep(r.passed), refused: keep(r.refused) };
}

/** What the recorded loans returned and moved: February's largest at the first version of the lock, and at the new one the sudden lie, which only the first version paid, and the loss. The proof page compares it with the network's hash. */
function lockResults() {
  const d = json("deployments/testnet-door.json"), last = d && d.loans.length - 1, pools = d && ["open_pool", "door"].map((n) => d.contracts[n].id);
  const steps = d?.story?.steps.filter((s) => (s.loan === last && pools.includes(s.tx.on)) || s.step.startsWith("A LOSS"));
  steps?.push(...["deployments/testnet-worst-price.json", "deployments/testnet-lock-v3.json"].flatMap((f) => json(f)?.story?.steps ?? []).filter((s) => s.tx.ok && (s.step.startsWith("THE ATTACK") || s.step.startsWith("A LOSS"))));
  const liquidation = json("deployments/testnet-liquidation-v3.json");
  if (liquidation?.passed && liquidation.refused) steps?.push(liquidation.passed, liquidation.refused);
  const saved = steps && loadEvidence(`${root}deployments/evidence`);
  return steps ? Object.fromEntries(steps.map(({ tx: { hash } }) => {
    const { operations, sorobanMeta } = xdr.TransactionMeta.fromXDR(saved.get(hash).resultMetaXdr, "base64").v4;
    return [hash, { value: sorobanMeta.returnValue.toXDR("base64"), events: operations.flatMap((o) => o.events).map((e) => e.toXDR("base64")) }];
  })) : null;
}

/** The facts of 22 February that the replay file doesn't hold: the purchase that moved the price, and when borrowing stopped. */
function incident() {
  const recorded = text("fixtures/recorded-ledgers/yieldblox-2026-02-22.jsonl");
  // Only the spec records the ledger that closed the pool: "| 01:35:38 | 61341144 | Pool goes on ice ...".
  const ice = text("docs/SPEC.md")?.match(/\| (\d\d:\d\d:\d\d) \| \d+ \| Pool goes on ice/);
  if (!recorded || !ice) return null;
  const trades = recorded.trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.kind === "trade" && r.base === "USTRY");
  const i = trades.reduce((best, t, k) => (t.price > trades[best].price ? k : best), 0);
  const t = trades[i];
  const day = new Date(t.ts * 1000).toISOString().slice(0, 10);
  return { ts: t.ts, cost_usdc: t.counter_amount, price: t.price, price_before: trades[i - 1].price, stopped_ts: Date.parse(`${day}T${ice[1]}Z`) / 1000 };
}

/** eval/fixed-v2.1-example.json is 110 KB: keep the labels and, per reserve, what the frozen numbers did with and without a second price on the later data. */
function fixedExample() {
  const e = json("eval/fixed-v2.1-example.json");
  if (!e) return null;
  const reserves = e.reserves.map((r) => {
    const { from_ts, to_ts, policies } = r.periods.later;
    const run = (name) => policies[name] && (({ freezes, false_alarms, needs_the_dao, bad_prints_caught }) => ({ freezes, false_alarms, needs_the_dao, bad_prints_caught }))(policies[name].recorded_rounds);
    const without = run("frozen_750"), required = run("frozen_750_reference_required") ?? null;
    // A second price goes into the pool's policy file only if the example chose it on the earlier data and it had no false alarm later.
    const second_price = r.chosen_on_the_earlier_period.policy === "frozen_750_reference_required" && required.false_alarms === 0 ? r.reference : null;
    return { reserve: r.reserve, asset: r.asset, max_dev_pct: r.adapter_max_dev_pct, first_ts: r.periods.earlier.from_ts, later_from_ts: from_ts, last_ts: to_ts, without, required, second_price };
  });
  return { label: e.label, pool: e.pool.contract, reserves };
}

/** Names the frozen rule. Line ends are made equal first, as in crates/watcher. */
function thresholdsSha() {
  return createHash("sha256").update((text("eval/thresholds.json") ?? "").replace(/\r\n/g, "\n")).digest("hex");
}

/** eval/live-shadow.jsonl is several MB and grows: keep only counts and trips. Line types are described in crates/watcher/src/shadow.rs. */
function reduceShadow() {
  const log = text("eval/live-shadow.jsonl");
  if (log === null) return null;
  const sha = thresholdsSha();
  const s = {
    first_ts: null, last_ts: null, first_live_ts: null, rounds: 0, backfilled: 0, live: 0, judged_live: 0, judgements: 0, could_not_judge: 0,
    other_thresholds: 0, missing_rounds: 0, trips: [],
  };
  // Without the final newline the last line is half written.
  for (const line of log.slice(0, log.lastIndexOf("\n")).split("\n")) {
    const r = JSON.parse(line);
    if (r.type === "gap") s.missing_rounds += r.missing_rounds;
    if (r.type !== "round") continue;
    s.rounds++;
    s.first_ts = Math.min(s.first_ts ?? r.ts, r.ts);
    s.last_ts = Math.max(s.last_ts ?? r.ts, r.ts);
    if (r.backfilled) { s.backfilled++; continue; }
    s.live++;
    if (!r.verdict) continue;
    // Only verdicts made live under the committed thresholds count.
    if (r.verdict.thresholds_sha256 !== sha) { s.other_thresholds++; continue; }
    s.judged_live++;
    s.first_live_ts ??= r.ts;
    s.judgements += r.verdict.judged;
    for (const [asset, v] of Object.entries(r.verdict.not_ok)) {
      if (v.tripped) s.trips.push({ asset, ts: r.ts, ledger: r.ledger, ...v });
      else s.could_not_judge++;
    }
  }
  return s;
}

/** For the page "Plan a pool": the last 90 days of the assets that eval/README.md calls "fit", and why the others are not offered. One gzipped file for each asset, a line for each round: the price minus the one before, empty without a price. The rounds have their own file. Read in src/lib/plan-data.ts. */
function packPlan() {
  const dir = "crates/backfill/data/", files = ["calibration.csv.gz", "holdout.csv.gz"], judged = json("eval/results.json")?.assets;
  const big = json("eval/big-tests/results/run-deployed-18.json");
  if (!judged || !big || !files.every((f) => existsSync(root + dir + f))) return null;
  // The feed hands out prices that are up to 255 rounds old, so the first moment needs 256 rounds before it.
  const DAYS = 90, LEAD = 256, fit = judged.filter((a) => a.suitability === "fit"), others = judged.filter((a) => a.suitability !== "fit"), last = [], rows = [];
  const list = json(`${dir}assets.json`), short = (a) => (list[a.index].name ?? a.asset).split(":")[0].replace(" ", "");
  for (const f of files) for (const line of gunzipSync(readFileSync(root + dir + f)).toString().trim().split("\n")) {
    const c = line.split(",");
    rows.push({ round: c[2] / 300, lag: c[1], prices: fit.map((a, k) => { const x = c[3 + a.index]; return x === "=" ? last[k] : x ? (last[k] = BigInt(x)) : null; }) });
  }
  const cut = rows.slice(-DAYS * 288 - LEAD);
  const pack = (name, lines) => {
    const file = `plan-${name}.bin`, packed = gzipSync(lines.join("\n"), { level: 9 });
    writeFileSync(history + file, packed);
    return { file, bytes: packed.length };
  };
  return {
    // The page names the thorough test only once it is in the repository.
    thorough: existsSync(root + "scripts/pool-test.ts") && existsSync(root + "docs/TEST-YOUR-POOL.md"),
    action: existsSync(root + "action.yml"),
    // Honest loans of the big count, over all 13 months: by our lock as we set it, on every price history and on the assets offered here.
    big: { histories: big.series, loans: [80, 95, 99, 100].map((size) => {
      const rows = big.loans.filter((r) => r[1] === "worst-price, second source decides" && r[2] === size);
      const sum = (rs) => ({ loans: rs.reduce((n, r) => n + r[3], 0), refused: rs.reduce((n, r) => n + r[4] + r[5], 0) });
      return { size, all: sum(rows), here: sum(rows.filter((r) => r[0] === "11 assets called fit")) };
    }) },
    days: DAYS, rounds: pack("rounds", cut.map((r, i) => `${i ? r.round - cut[i - 1].round : r.round} ${r.lag}`)),
    assets: fit.map((a, k) => {
      let before = 0n;
      const lines = cut.map(({ prices: { [k]: p } }) => { if (p === null) return ""; const d = p - before; before = p; return String(d); });
      return { name: short(a), token: list[a.index].contract, last_price: Number(before) / 1e14, ...pack(short(a), lines) };
    }),
    // The second limit is the one of eval/README.md: no recent price at more than 5% of the rounds.
    others: { silent: others.filter((a) => a.blind_pct > 5).map((a) => a.asset), jumps: others.filter((a) => a.blind_pct <= 5).map((a) => a.asset) },
  };
}

/** One file per asset: gzipped columns of n ticks. Decoded in src/lib/rule.ts. */
function packHistory() {
  const dir = "crates/backfill/data/";
  const files = ["calibration.csv.gz", "holdout.csv.gz"].map((f) => dir + f);
  if (!thresholds || !files.every((f) => existsSync(root + f))) return null;
  // Same names as crates/backfill `names()`: the code, plus the start of the issuer if two assets share it.
  const list = json(dir + "assets.json");
  const code = (a) => a.name?.split(":")[0];
  const name = (a) =>
    a.name === "native" ? "XLM"
    : !a.name ? a.contract
    : list.filter((b) => code(b) === code(a)).length > 1 ? a.name.slice(0, a.name.indexOf(":") + 5)
    : code(a);
  // The pool's own assets, plus the thinnest market on the feed so the page also shows where the rule does badly.
  const pool = thresholds.calibration.pool_assets;
  const wanted = list.map((a, i) => ({ i, name: name(a), pool: pool.includes(name(a)) })).filter((a) => a.pool || a.name === "SSLX");
  const cols = wanted.map(() => []);
  let split = null;
  for (const f of files) {
    const last = [];
    const lines = gunzipSync(readFileSync(root + f)).toString().trim().split("\n");
    split = Number(lines[0].split(",")[2]);
    for (const line of lines) {
      const c = line.split(",");
      wanted.forEach((a, k) => {
        const cell = c[3 + a.i];
        if (!cell) return;
        if (cell !== "=") last[k] = BigInt(cell);
        cols[k].push([last[k], Number(c[2]), Number(c[1]), Number(c[0])]);
      });
    }
  }
  return {
    split_ts: split, files,
    assets: wanted.map((a, k) => {
      const t = cols[k], n = t.length;
      const price = new BigInt64Array(n), ts = new Uint32Array(n), lag = new Uint32Array(n), ledger = new Uint32Array(n);
      t.forEach((r, i) => {
        price[i] = r[0];
        ts[i] = r[1] - (i ? t[i - 1][1] : 0);
        lag[i] = r[2];
        ledger[i] = r[3] - (i ? t[i - 1][3] : 0);
      });
      const file = `${a.name.replace(/\W/g, "-")}.bin`;
      const packed = gzipSync(Buffer.concat([price, ts, lag, ledger].map((x) => Buffer.from(x.buffer))), { level: 9 });
      writeFileSync(history + file, packed);
      return { name: a.name, pool: a.pool, file, rounds: n, bytes: packed.length };
    }),
  };
}

/** What the comparison of the stand-in with Stellar's own host found. Null, so that the page says nothing, unless it was large and found no difference. */
function comparison() {
  const f = `${root}eval/browser-tests/results.json`;
  if (!existsSync(f)) return null;
  const { cases, transactions, different, run } = JSON.parse(readFileSync(f, "utf8"));
  return cases >= 100_000 && different === 0 ? { cases, transactions, run } : null;
}

/** The totals of docs/WHO-READS-PRICES.md. No address goes to the site. */
/** The newest mainnet dry run, written by scripts/mainnet-dryrun.ts: one row per simulated call, nothing signed or sent. */
function dryRun() {
  const base = "eval/mainnet-dryrun/";
  const newest = existsSync(root + base) ? readdirSync(root + base).filter((d) => /^\d+$/.test(d)).sort((a, b) => a - b).pop() : undefined;
  const saved = newest && json(`${base}${newest}/results.json`);
  if (!saved) return null;
  return {
    ledger: saved.from_ledger,
    to_ledger: saved.to_ledger,
    read_at: saved.read_at,
    placeholder: saved.placeholder_lock,
    rows: saved.rows.map(({ pool, call, accepted, error, fee_xlm, signatures, proof }) => ({ pool, call, accepted, error, fee_xlm, signatures, proof: `${base}${newest}/${proof}` })),
  };
}

function readers() {
  const saved = json("packages/census/readers/results.json");
  if (!saved) return null;
  const awake = saved.readers.filter((r) => r.awake && r.kind !== "adapter"), n = (f) => awake.filter(f).length;
  return { to: saved.read.to, all: awake.length, used: n((r) => r.used), one_company: n((r) => r.companies === 1), no_pool: n((r) => r.kind !== "lending pool"), pools: n((r) => r.kind === "lending pool"), pools_one_company: n((r) => r.kind === "lending pool" && r.companies === 1) };
}

/** What left the simulated pools of eval/compare at a false price, for the choice on the owners' page. The same runs as the tables that scripts/compare-table.ts writes. */
function choice() {
  const saved = ["results", "three"].map((f) => json(`eval/compare/${f}.json`));
  if (saved.some((s) => !s)) return null;
  const runs = saved.flatMap((s) => s.runs), loss = (story, design) => {
    const r = runs.filter((r) => r.story === story && r.design === design);
    // The plain pool is in both files. In the second one its own source is another.
    const { left_at_a_false_price_usd: left, loans_at_a_false_price: { usd: lent }, bad_debt_usd, taken_in_a_false_liquidation_usd: sold } = r[0];
    return { left, lent, safe: lent > 0 && bad_debt_usd.attacker + sold === 0 };
  };
  const ways = (story) => ({ plain: loss(story, "plain"), three: loss(story, "majority feed"), lock: loss(story, "door") });
  return { one: ways("February, one source"), two: ways("February, both sources, two hours") };
}

/** Every recorded transaction of the test network: who sent it, in which ledger, whether it worked, and a hash of what was signed and of the result. The page "Run our tests" compares them with Stellar's servers. */
function receipts() {
  if (!existsSync(`${root}deployments/evidence`)) return null;
  const sources = [], txs = [...loadEvidence(`${root}deployments/evidence`).values()].map((e) => {
    const { source } = TransactionBuilder.fromXDR(e.envelopeXdr, Networks.TESTNET);
    if (!sources.includes(source)) sources.push(source);
    return [e.hash, sources.indexOf(source), e.ledger, e.status === "SUCCESS" ? 1 : 0, createHash("sha256").update(e.envelopeXdr + e.resultXdr).digest("hex").slice(0, 16)];
  });
  return { sources, txs };
}

// The shadow watch (#/watch, /api/status): the two records of the frozen rule on real mainnet prices, counts only, no pool names.
function watchRecord() {
  const every = json("eval/mainnet-replay/results.json")?.every_day, both = json("eval/forward/result.json"), second = json("eval/forward-2/rule.json");
  return {
    every: every && {
      from: every.from,
      until_round: every.until_round,
      by_asset: every.rule.by_asset,
      refusals: every.rule.refusals.map(({ at, asset, off_pct }) => ({ at, asset, off_pct })),
    },
    both: both && { start_utc: both.start_utc, end_utc: both.end_utc, status: both.status, rounds: both.rounds.possible, live: both.rounds.live, prices: both.prices.live, alarms: both.alarms.length },
    second: second && { start_utc: second.start_utc },
  };
}

/** The board on #/status: each workflow's schedule as its file says it, and what the board reads again from testnet, taken from the records. */
function statusParts() {
  const dir = `${root}.github/workflows/`;
  const crons = Object.fromEntries(
    readdirSync(dir)
      .filter((f) => f.endsWith(".yml"))
      .map((f) => [f, [...readFileSync(dir + f, "utf8").matchAll(/^\s*-\s*cron:\s*["']([^"']+)["']/gm)].map((m) => m[1])]),
  );
  const v3 = json("deployments/testnet-lock-v3.json"), v4 = json("deployments/testnet-owner-delay-v4.json");
  const multi = json("deployments/testnet-multisig-owner.json"), through = json("deployments/testnet-through-the-lock.json");
  return {
    crons,
    lock: v3 && { id: v3.contracts.new_lock.id, feed: v3.contracts.feed_a.id, asset: v3.contracts.collateral.id, max_age: Number(v3.policy.max_age) },
    delay: v4 && { id: v4.contracts.owner_delay, admin: v4.delay_admin.after_run, wasm: v4.owner_delay_wasm.sha256, at: v4.installed_at },
    multisig: multi && { owner: multi.accounts.owner, signers: multi.multisig.signers.length, master: multi.multisig.master_weight, med: multi.multisig.thresholds.med },
    through: through && { hash: through.through_lock.tx.hash, answer: through.through_lock.answer, lock: through.lock },
  };
}
