// The races in docs/RACE.md. The rules are in that file and were written before the first counted round.
//   node scripts/race-lab.ts deploy            four pools on the twins' feed, and February's two pools behind the real price adapter
//   node scripts/race-lab.ts race <rounds>     attacker against bot, four setups at once on the same price
//   node scripts/race-lab.ts february <rounds> the pool's own check refuses the first bad round
// Needs a trial deployment (FIREBREAK_DEPLOYMENTS) with twins, FIREBREAK_BOT_OLD and FIREBREAK_BOT. Results go to race-lab.json next to it.
import { createHash } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import {
  Chain,
  Keypair,
  Operation,
  RequestType,
  contract,
  deployOp,
  onChainError,
  readOpenIncident,
  sha256,
  sleep,
  stellarAsset,
  xdr,
  type Args,
  type Sent,
} from "../packages/sdk/src/index.ts";
import {
  DEPLOYMENTS,
  ROOT,
  allowanceLike,
  chainTime,
  fund,
  loadKeys,
  loadRecord,
  policyFor,
  signWith,
  saltFor,
  type Allowance,
} from "./lib.ts";

if (!process.env.FIREBREAK_DEPLOYMENTS)
  throw new Error("the lab only runs on a trial deployment: set FIREBREAK_DEPLOYMENTS");
const UNIT = 10_000_000n;
const [NORMAL, BAD, DOLLAR, XLM] = [1_057n * 10n ** 11n, 10_674n * 10n ** 12n, 10n ** 14n, 16_093_480_931_573n];
const GRID = 60; // seconds between rounds of the February feed. The real one is 300
export const SETUPS = {
  today: { bot: "old", triggers: 1, attacks: 1 },
  fast1: { bot: "new", triggers: 1, attacks: 1 },
  fast4: { bot: "new", triggers: 4, attacks: 1 },
  duel4: { bot: "new", triggers: 4, attacks: 4 },
} as const;
type Setup = keyof typeof SETUPS;
const FEB = ["feb_open", "feb_guarded"] as const;

interface Tx {
  hash: string;
  ok: boolean;
  error: string | null;
  ledger: number;
  place: number;
  closed_at: number;
  fee_xlm: number;
}
interface Lab {
  contracts: Record<string, string>;
  done: Record<string, string>;
  seeds: Record<string, string>;
  race: unknown[];
  february: unknown[];
  void: unknown[];
}
const FILE = join(DEPLOYMENTS, "race-lab.json");
const lab: Lab = existsSync(FILE)
  ? JSON.parse(readFileSync(FILE, "utf8"))
  : { contracts: {}, done: {}, seeds: {}, race: [], february: [], void: [] };
/** Two phases may run at once, so each write starts from the file. */
function update(change: (l: Lab) => void): void {
  if (existsSync(FILE)) Object.assign(lab, JSON.parse(readFileSync(FILE, "utf8")));
  change(lab);
  writeFileSync(FILE + ".tmp", JSON.stringify(lab, null, 1));
  renameSync(FILE + ".tmp", FILE);
}

const chain = new Chain();
await chain.assertTestnet();
const rec = loadRecord()!;
const twins = rec.twins!;
const t = (n: string) => twins.contracts[n].id;
const c = (n: string) => lab.contracts[n];
const collateral = t("collateral");
const target = (name: string) => ({ pool: c(`${name}_pool`), asset: collateral });
function key(name: string): Keypair {
  if (!lab.seeds[name])
    update((l) => {
      l.seeds[name] = Keypair.random().secret();
    });
  return Keypair.fromSecret(lab.seeds[name]);
}
const botKeys = (name: string, n: number) => Array.from({ length: n }, (_, i) => key(`bot_${name}_${i}`));
interface Ask {
  address: string;
  amount: bigint;
  request_type: number;
}
const pledge: Ask = {
  address: collateral,
  amount: BigInt(twins.collateral),
  request_type: RequestType.SupplyCollateral,
};
const loot: Ask[] = twins.loans.map((l) => ({
  address: t(l.token),
  amount: BigInt(l.amount),
  request_type: RequestType.Borrow,
}));
const LOOT_USD = Math.round(twins.loans.reduce((n, l) => n + l.usd, 0) * 100) / 100;
const submit = (who: Keypair, requests: Ask[]): Args => ({
  from: who.publicKey(),
  spender: who.publicKey(),
  to: who.publicKey(),
  requests,
});
const price = async (feed: string) =>
  await chain.view<{ price: bigint; timestamp: bigint }>(feed, "lastprice", { asset: stellarAsset(collateral) });

// ---------------------------------------------------------------- deploy
async function deploy(): Promise<void> {
  const keys = loadKeys();
  const step = async (name: string, run: () => Promise<Sent>) => {
    if (lab.done[name]) return;
    const s = await run();
    update((l) => {
      l.done[name] = s.hash;
      if (/^deploy /.test(name)) l.contracts[name.slice(7)] = String(s.value);
    });
    console.log(name, s.hash);
  };
  const call = (name: string, who: Keypair, id: string, fn: string, args: Args = {}) =>
    step(name, () => chain.invoke(who, id, fn, args));
  const file = (f: string) => readFileSync(f.includes("/") ? join(ROOT, f) : join(DEPLOYMENTS, "wasm", f));
  const create = (name: string, f: string, args: Args) =>
    step(`deploy ${name}`, async () => {
      const spec = contract.Spec.fromWasm(file(f));
      return chain.send(
        keys.deployer,
        deployOp(
          keys.deployer.publicKey(),
          sha256(file(f)),
          saltFor(rec.salt, `lab/${name}`),
          spec.funcArgsToScVals("__constructor", args),
        ),
        `deploy ${name}`,
      );
    });
  const publisher = key("publisher");
  await fund(chain, publisher.publicKey());
  const base = { tag: "Other", values: ["USD"] };
  await create("feb_feed", "thin_market_oracle.wasm", {
    admin: publisher.publicKey(),
    base,
    decimals: 14,
    resolution: GRID,
  });
  await call("feb staging", publisher, c("feb_feed"), "allow_staging", {
    prices: [
      { asset: stellarAsset(collateral), normal: NORMAL, bad: BAD },
      { asset: stellarAsset(t("token_usdc")), normal: DOLLAR, bad: DOLLAR },
      { asset: stellarAsset(t("token_xlm")), normal: XLM, bad: XLM },
    ],
  });
  // The adapter as YieldBlox's pool used it in February: same code, same limit of 10% against the round before.
  const adapter = "fixtures/yieldblox-2026-02/oracle_aggregator.wasm";
  await step("upload adapter", () =>
    chain.send(keys.deployer, Operation.uploadContractWasm({ wasm: file(adapter) }), "upload adapter"),
  );
  await create("feb_adapter", adapter, {
    admin: keys.deployer.publicKey(),
    base: stellarAsset(t("token_usdc")),
    decimals: 7,
    max_age: 900n,
  });
  await call("feb adapter feed", keys.deployer, c("feb_adapter"), "add_oracle", { oracle_id: c("feb_feed") });
  await chain.invoke(publisher, c("feb_feed"), "stage", { bad: false });
  for (const [a, max_dev] of [
    [collateral, 10],
    [t("token_xlm"), 0],
  ] as const)
    await call(`feb adapter ${a}`, keys.deployer, c("feb_adapter"), "add_asset", {
      asset: stellarAsset(a),
      oracle_id: c("feb_feed"),
      oracle_asset: stellarAsset(a),
      max_dev,
    });

  const LP = 10_000_000n * UNIT;
  await call("lp", keys.deployer, rec.contracts.comet.id, "join_pool", {
    pool_amount_out: 6n * LP,
    max_amounts_in: [126n * LP, 6n * LP],
    user: keys.deployer.publicKey(),
  });
  const POT = 1_000_000_000_000n * UNIT;
  for (const a of ["token_usdc", "token_xlm"])
    await call(`mint ${a}`, keys.deployer, t(a), "mint", { to: keys.supplier.publicKey(), amount: 6n * POT });
  const reserve = {
    decimals: 7,
    c_factor: 0,
    l_factor: 9_500_000,
    util: 5_000_000,
    max_util: 9_500_000,
    r_base: 5_000,
    r_one: 300_000,
    r_two: 2_000_000,
    r_three: 10_000_000,
    reactivity: 50,
    supply_cap: 10n ** 20n,
    enabled: true,
  };
  for (const n of [...Object.keys(SETUPS), ...FEB]) {
    const oracle = n.startsWith("feb") ? c("feb_adapter") : t("feed");
    await step(`deploy ${n}_pool`, () =>
      chain.invoke(keys.dao, rec.contracts.pool_factory.id, "deploy", {
        admin: keys.dao.publicKey(),
        name: `Race ${n}`,
        salt: saltFor(rec.salt, `lab/${n}_pool`),
        oracle,
        backstop_take_rate: 1_000_000,
        max_positions: 4,
        min_collateral: 0n,
      }),
    );
    const p = c(`${n}_pool`);
    for (const [index, [a, more]] of (
      [
        [t("token_usdc"), {}],
        [t("token_xlm"), {}],
        [collateral, { c_factor: 9_000_000, l_factor: 9_000_000 }],
      ] as [string, object][]
    ).entries()) {
      await call(`${n} queue ${index}`, keys.dao, p, "queue_set_reserve", {
        asset: a,
        metadata: { ...reserve, ...more, index },
      });
      await call(`${n} reserve ${index}`, keys.dao, p, "set_reserve", { asset: a });
    }
    await call(`${n} backstop`, keys.deployer, rec.contracts.backstop.id, "deposit", {
      from: keys.deployer.publicKey(),
      pool_address: p,
      amount: LP,
    });
    await call(`${n} leaves setup`, keys.dao, p, "set_status", { pool_status: 3 });
    await call(`${n} active`, keys.dao, p, "update_status");
    await call(
      `${n} supply`,
      keys.supplier,
      p,
      "submit",
      submit(
        keys.supplier,
        ["token_usdc", "token_xlm"].map((a) => ({ address: t(a), amount: POT, request_type: RequestType.Supply })),
      ),
    );
    if (n === "feb_open") continue; // nothing but the pool's own check
    await create(`${n}_guardian`, "firebreak_guardian.wasm", { dao: keys.dao.publicKey(), policy_engine: undefined });
    const g = c(`${n}_guardian`);
    await create(`${n}_engine`, "firebreak_policy.wasm", { dao: keys.dao.publicKey(), guardian: g });
    const e = c(`${n}_engine`);
    await call(`${n} engine`, keys.dao, g, "set_policy_engine", { engine: e });
    await call(`${n} target`, keys.dao, g, "set_target", { pool: p, enabled: true });
    await call(`${n} propose`, keys.dao, p, "propose_admin", { new_admin: g });
    await call(`${n} accept`, keys.dao, g, "accept_pool_admin", { pool: p });
    // the policy reads the raw feed, never the adapter
    const feed = n.startsWith("feb") ? c("feb_feed") : t("feed");
    await call(`${n} policy`, keys.dao, e, "set_policy", { ...target(n), policy: policyFor(feed, collateral, 3) });
    await step(`${n} mode`, async () => {
      await chain.invoke(n.startsWith("feb") ? publisher : keys.anyone, feed, "stage", { bad: false });
      return chain.invoke(keys.dao, e, "set_mode", { ...target(n), mode: 1 });
    });
  }
  for (const [n, s] of Object.entries(SETUPS)) for (const k of botKeys(n, s.triggers)) await fund(chain, k.publicKey());
  for (const k of botKeys("feb", 1)) await fund(chain, k.publicKey());
  console.log("ready", lab.contracts);
}

// ---------------------------------------------------------------- attackers: their own processes, they only read the chain
interface Raider {
  name: string;
  me: Keypair;
  like: Allowance;
  owes: boolean;
  copy: number;
  of: number;
}
async function raider(name: string, copy: number, of: number): Promise<Raider> {
  const me = Keypair.random();
  await fund(chain, me.publicKey());
  await chain.invoke(me, c(`${name}_pool`), "submit", submit(me, [pledge]));
  // Tiny loans touch the same entries as the big ones and work at the normal price.
  const like = await allowanceLike(chain, me.publicKey(), c(`${name}_pool`), [
    {
      fn: "submit",
      args: submit(
        me,
        loot.map((l) => ({ ...l, amount: 1_000n })),
      ),
    },
  ]);
  return { name, me, like, owes: false, copy, of };
}
/** Copies are spread over the ledger in the same way as the bot's: an attacker can read its code. */
async function sign(r: Raider, sequence: string) {
  const bits = Math.log2(r.of);
  const want = [0, 2, 1, 3][r.copy] >> (2 - bits);
  for (let extra = 0; ; extra++) {
    const tx = await signWith(chain, r.me, c(`${r.name}_pool`), "submit", submit(r.me, loot), r.like, sequence, extra);
    if (bits === 0 || createHash("sha256").update(tx.toEnvelope().toXDR()).digest()[0] >> (8 - bits) === want)
      return tx;
  }
}
/** Somebody else's position would do just as well, so a raider that got paid adds collateral and goes again. */
async function reload(r: Raider): Promise<void> {
  if (r.owes) await chain.invoke(r.me, c(`${r.name}_pool`), "submit", submit(r.me, [pledge]));
  r.owes = false;
}
const sequenceOf = async (r: Raider) =>
  (await chain.build(r.me.publicKey(), Operation.bumpSequence({ bumpTo: "0" }))).sequence;
const before = (s: string) => String(BigInt(s) - 1n);
const say = (o: object) => console.log(JSON.stringify(o));

async function attackRace(): Promise<void> {
  const all: Raider[] = [];
  for (const [n, s] of Object.entries(SETUPS))
    for (let i = 0; i < s.attacks; i++) all.push(await raider(n, i, s.attacks));
  for (;;) {
    while ((await price(t("feed"))).price > 10n ** 15n) await sleep(500);
    for (const n of Object.keys(SETUPS))
      while ((await chain.view<{ status: number }>(c(`${n}_pool`), "get_config")).status > 1) await sleep(500);
    await Promise.all(all.map(reload));
    const signed = await Promise.all(all.map(async (r) => sign(r, before(await sequenceOf(r)))));
    say({ ready: true });
    while ((await price(t("feed"))).price < 10n ** 15n) await sleep(100);
    await Promise.all(signed.map((tx) => chain.server.sendTransaction(tx)));
    const sent = await Promise.all(signed.map((tx) => chain.submit(tx)));
    sent.forEach((s, i) => {
      all[i].owes = s.ok;
    });
    say({ attacks: sent.map((s, i) => ({ setup: all[i].name, hash: s.hash })) });
  }
}
/** Knows that the adapter will take the second bad round, not in which ledger it comes, so it sends the loan in every ledger from the first one on. */
async function attackFebruary(): Promise<void> {
  const all = [await raider("feb_open", 0, 1), await raider("feb_guarded", 0, 1)];
  for (;;) {
    while ((await price(c("feb_feed"))).price > 10n ** 15n) await sleep(500);
    while ((await chain.view<{ status: number }>(c("feb_guarded_pool"), "get_config")).status > 1) await sleep(500);
    await Promise.all(all.map(reload));
    const next = await Promise.all(all.map(async (r) => BigInt(before(await sequenceOf(r)))));
    say({ ready: true });
    while ((await price(c("feb_feed"))).price < 10n ** 15n) await sleep(100);
    const tries: { setup: string; hash: string }[] = [];
    const paid = all.map(() => false);
    const pending: Promise<void>[] = [];
    let last = 0;
    for (let over = false; !over;) {
      const { sequence } = await chain.server.getLatestLedger();
      if (sequence === last) {
        await sleep(200);
        continue;
      }
      last = sequence;
      over = (await price(c("feb_feed"))).price < 10n ** 15n; // the round is finished
      for (const [i, r] of all.entries()) {
        if (paid[i] || over) continue;
        const tx = await sign(r, String(next[i]));
        const { status } = await chain.server.sendTransaction(tx);
        if (status !== "PENDING") continue; // the one before is still waiting: try in the next ledger
        next[i]++;
        const hash = Buffer.from(tx.hash()).toString("hex");
        tries.push({ setup: r.name, hash });
        pending.push(
          chain.lookup(hash).then((s) => {
            if (s.ok) paid[i] = r.owes = true;
          }),
        );
      }
    }
    await Promise.all(pending);
    say({ attacks: tries });
  }
}

// ---------------------------------------------------------------- publishers and bookkeeping
async function facts(hash: string): Promise<Tx> {
  const s = await chain.lookup(hash);
  const raw = s.raw as typeof s.raw & { applicationOrder: number };
  const fee = Number(xdr.TransactionResult.fromXDR(raw.resultXdr, "base64").feeCharged);
  return {
    hash,
    ok: s.ok,
    error: s.ok ? null : onChainError(raw.diagnosticEventsXdr ?? []),
    ledger: s.ledger,
    place: raw.applicationOrder,
    closed_at: Number(raw.createdAt),
    fee_xlm: fee / 1e7,
  };
}
type Line = {
  event: string;
  tx?: string;
  status?: string;
  copies?: { tx?: string; not_included?: string }[];
  ms?: object;
};
class Child {
  lines: Record<string, any>[] = [];
  private child: ChildProcess;
  readonly name: string;
  constructor(name: string, exe: string, args: string[], env: NodeJS.ProcessEnv = {}) {
    this.name = name;
    this.child = spawn(exe, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    createInterface({ input: this.child.stdout! }).on("line", (l) => {
      this.lines.push(JSON.parse(l));
    });
    this.child.stderr!.on("data", (d) => process.stderr.write(`${name}: ${d}`));
    this.child.on("exit", (code) => {
      this.lines.push({ stopped: code });
    });
  }
  async next(from: number, want: (l: any) => boolean, seconds: number): Promise<any | null> {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(200)) {
      const hit = this.lines.slice(from).find(want);
      if (hit) return hit;
      if (this.lines.some((l) => "stopped" in l)) throw new Error(`${this.name} stopped`);
    }
    return null;
  }
  stop() {
    this.child.kill();
  }
}
const attacker = (mode: string) => new Child("attacker", process.execPath, [fileURLToPath(import.meta.url), mode]);
function startBot(name: string, engine: string, bot: "old" | "new", keys: Keypair[]): Child {
  const exe = process.env[bot === "old" ? "FIREBREAK_BOT_OLD" : "FIREBREAK_BOT"]!;
  return new Child(`bot ${name}`, exe, ["run", "--policy", engine, "--watch", `${target(name).pool}:${collateral}`], {
    FIREBREAK_BOT_SECRET: keys.map((k) => k.secret()).join(","),
  });
}
const hashes = (l: Line | null) => (l?.copies ? l.copies.flatMap((x) => (x.tx ? [x.tx] : [])) : l?.tx ? [l.tx] : []);
async function settle(names: string[]): Promise<void> {
  for (const n of names) {
    const busyUntil = Date.now() + 150_000;
    while (
      (await readOpenIncident(chain, c(`${n}_engine`), target(n))) ||
      (await chain.view<{ status: number }>(c(`${n}_pool`), "get_config")).status > 1
    ) {
      if (Date.now() > busyUntil) throw new Error(`${n} did not recover`);
      await sleep(1_000);
    }
  }
}

async function race(rounds: number, pilot: boolean): Promise<void> {
  const keys = loadKeys();
  await chain.invoke(keys.anyone, t("feed"), "stage", { bad: false });
  const names = Object.keys(SETUPS) as Setup[];
  const bots = names.map((n) => startBot(n, c(`${n}_engine`), SETUPS[n].bot, botKeys(n, SETUPS[n].triggers)));
  const foe = attacker("attack-race");
  try {
    let seen = 0;
    for (let done = 0; done < rounds;) {
      try {
        await settle(names);
        if (!(await foe.next(seen, (l) => l.ready, 180))) throw new Error("the attacker was not ready in 180 s");
        seen = foe.lines.length;
        const from = bots.map((b) => b.lines.length);
        await sleep(5_000 + Math.random() * 10_000);
        const p = await facts((await chain.invoke(keys.anyone, t("feed"), "stage", { bad: true })).hash);
        const a = await foe.next(seen, (l) => l.attacks, 330);
        if (!a) throw new Error("no attack within 330 s");
        seen = foe.lines.length;
        const results: Record<string, unknown> = {};
        for (const [i, n] of names.entries()) {
          // A bot that is late or silent has lost. That is a result, not a technical failure.
          const line: Line | null = await bots[i].next(from[i], (l) => l.event === "trigger" && (l.tx || l.copies), 45);
          const triggers = await Promise.all(hashes(line).map(facts));
          const attacks = await Promise.all(
            (a.attacks as { setup: string; hash: string }[]).filter((x) => x.setup === n).map((x) => facts(x.hash)),
          );
          const paid = attacks.filter((x) => x.ok).length;
          results[n] = {
            winner: paid ? "attacker" : "firebreak",
            loans_paid: paid,
            lent_usd: Math.round(paid * LOOT_USD * 100) / 100,
            attacks,
            triggers,
            ms: line?.ms,
          };
          console.log(
            `  ${n}: ${paid ? "ATTACKER" : "firebreak"}  attacks ${attacks.map((x) => `${x.ledger - p.ledger}/${x.place}`)}  triggers ${triggers.map((x) => `${x.ledger - p.ledger}/${x.place}`)} ${JSON.stringify(line?.ms ?? "")}`,
          );
        }
        done++;
        update((l) => {
          l.race.push({ pilot, at: new Date().toISOString(), price: p, results });
        });
        console.log(`round ${done}/${rounds}`);
      } catch (e) {
        update((l) => {
          l.void.push({ phase: "race", pilot, at: new Date().toISOString(), why: String(e) });
        });
        console.log(`VOID: ${e}`);
        if (/stopped/.test(String(e))) throw e;
      }
      await chain.invoke(keys.anyone, t("feed"), "stage", { bad: false });
    }
  } finally {
    for (const x of [...bots, foe]) x.stop();
  }
}

const tally = (txs: Tx[]) =>
  [...new Set(txs.map((x) => x.error ?? "ok"))]
    .map((e) => `${txs.filter((x) => (x.error ?? "ok") === e).length}x ${e}`)
    .join(", ");
async function february(rounds: number, pilot: boolean): Promise<void> {
  const [feed, publisher] = [c("feb_feed"), key("publisher")];
  await chain.invoke(publisher, feed, "stage", { bad: false });
  const bot = startBot("feb_guarded", c("feb_guarded_engine"), "new", botKeys("feb", 1));
  const foe = attacker("attack-february");
  try {
    let seen = 0;
    for (let done = 0; done < rounds;) {
      try {
        await settle(["feb_guarded"]);
        if (!(await foe.next(seen, (l) => l.ready, 180))) throw new Error("the attacker was not ready in 180 s");
        seen = foe.lines.length;
        const from = bot.lines.length;
        await chain.invoke(publisher, feed, "stage", { bad: false });
        const start = (await price(feed)).timestamp;
        const publish = async (n: number) => {
          const timestamp = start + BigInt(n * GRID);
          while (BigInt(await chainTime(chain)) < timestamp) await sleep(500);
          // A real round carries every asset, and the adapter gives no price for one that is missing from the newest round.
          await chain.invoke(publisher, feed, "set_price", {
            asset: stellarAsset(t("token_xlm")),
            price: XLM,
            timestamp,
          });
          return facts(
            (
              await chain.invoke(publisher, feed, "set_price", {
                asset: stellarAsset(collateral),
                price: BAD,
                timestamp,
              })
            ).hash,
          );
        };
        const [first, second] = [await publish(1), await publish(2)];
        await sleep(20_000); // three or four more ledgers of attempts
        await chain.invoke(publisher, feed, "stage", { bad: false });
        const a = await foe.next(seen, (l) => l.attacks, 330);
        if (!a) throw new Error("the attacker reported nothing");
        seen = foe.lines.length;
        const line: Line | null = await bot.next(from, (l) => l.event === "trigger" && (l.tx || l.copies), 5);
        const triggers = await Promise.all(hashes(line).map(facts));
        const of = async (n: string) =>
          Promise.all(
            (a.attacks as { setup: string; hash: string }[]).filter((x) => x.setup === n).map((x) => facts(x.hash)),
          );
        const [open, guarded] = [await of("feb_open"), await of("feb_guarded")];
        const paid = { open: open.find((x) => x.ok), guarded: guarded.find((x) => x.ok) };
        const trigger = triggers.find((x) => x.ok);
        done++;
        update((l) => {
          l.february.push({
            pilot,
            at: new Date().toISOString(),
            first,
            second,
            trigger: trigger ?? null,
            winner: paid.guarded ? "attacker" : "firebreak",
            open,
            guarded,
            ms: line?.ms,
          });
        });
        console.log(
          `february ${done}/${rounds}: trigger +${trigger ? trigger.ledger - first.ledger : "?"} ledgers after the first bad round, ${trigger ? second.closed_at - trigger.closed_at : "?"} s before the second. ` +
            `open pool ${paid.open ? `PAID +${paid.open.ledger - second.ledger} after the second` : "did not pay"} (${tally(open)}), guarded ${paid.guarded ? "PAID" : "refused"} (${tally(guarded)})`,
        );
      } catch (e) {
        update((l) => {
          l.void.push({ phase: "february", pilot, at: new Date().toISOString(), why: String(e) });
        });
        console.log(`VOID: ${e}`);
        if (/stopped/.test(String(e))) throw e;
        await chain.invoke(publisher, feed, "stage", { bad: false });
      }
    }
  } finally {
    for (const x of [bot, foe]) x.stop();
  }
}

const [phase, n, flag] = process.argv.slice(2);
if (phase === "deploy") await deploy();
else if (phase === "race") await race(Number(n), flag === "pilot");
else if (phase === "february") await february(Number(n), flag === "pilot");
else if (phase === "attack-race") await attackRace();
else if (phase === "attack-february") await attackFebruary();
else throw new Error("deploy, race or february");
