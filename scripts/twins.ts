// Two pools with the same Blend code, assets, amounts and price feed. One has Firebreak, the other has nothing.
//   node scripts/twins.ts          the recorded story: one bad price, February's three loans on both pools, then an honest move
//   node scripts/twins.ts race     attacker against bot, 5 rounds, every result recorded
//   node scripts/twins.ts try      the same attack with fresh friendbot wallets. Needs no key of ours and records nothing
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import {
  Chain,
  Keypair,
  POLICY_ERROR,
  POOL_STATUS,
  RequestType,
  onChainError,
  readOpenIncident,
  sleep,
  stellarAsset,
  type Args,
  type Sent,
} from "../packages/sdk/src/index.ts";
import {
  chainTime,
  fund,
  keep,
  loadKeys,
  loadRecord,
  presign,
  saveRecord,
  txLink,
  type RaceRound,
  type TwinPool,
  type TwinStep,
  type TxEntry,
} from "./lib.ts";

const UNIT = 10_000_000n;
const HONEST = 113n * 10n ** 12n; // 1.13 after 1.057: 6.9% up, under the policy's 7.5%
const INVALID_POOL_STATUS = "contract #1206"; // Blend PoolError

const chain = new Chain();
await chain.assertTestnet();
const rec = loadRecord()!;
if (!rec?.twins?.contracts.protected_policy_engine)
  throw new Error("this record has no twin pools; run scripts/deploy-testnet.sh");
const { loans, collateral, contracts } = rec.twins;
const c = (n: string) => contracts[n].id;
const pools: Record<TwinPool, string> = { control: c("control_pool"), protected: c("protected_pool") };
const [feed, engine, asset] = [c("feed"), c("protected_policy_engine"), c("collateral")];
const target = { pool: pools.protected, asset };

function check(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`unexpected: ${what}`);
}
const statusOf = async (p: TwinPool) => (await chain.view<{ status: number }>(pools[p], "get_config")).status;
const open = () => readOpenIncident(chain, engine, target);
const stage = (who: Keypair, bad: boolean) => chain.invoke(who, feed, "stage", { bad });
type Request = { address: string; amount: bigint; request_type: number };
const submitArgs = (who: Keypair, requests: Request[]): Args => ({
  from: who.publicKey(),
  spender: who.publicKey(),
  to: who.publicKey(),
  requests,
});
const loan = (i: number): Request => ({
  address: c(loans[i].token),
  amount: BigInt(loans[i].amount),
  request_type: RequestType.Borrow,
});
const pledge: Request = { address: asset, amount: BigInt(collateral), request_type: RequestType.SupplyCollateral };
const send = (who: Keypair, p: TwinPool, ...requests: Request[]) =>
  chain.invoke(who, pools[p], "submit", submitArgs(who, requests));
async function wallet(): Promise<Keypair> {
  const k = Keypair.random();
  await fund(chain, k.publicKey());
  return k;
}

/** Normal prices, no open incident, protected pool lending: whatever the last visitor left. */
async function quiet(who: Keypair, log: (s: Sent, why: string) => void): Promise<void> {
  log(await stage(who, false), "a normal history, on the feed of both pools");
  const inc = await open();
  if (inc) {
    while ((await chain.server.getLatestLedger()).sequence <= inc.opened_ledger + 3) await sleep(1_500);
    try {
      log(await chain.invoke(who, engine, "recover", target), "the protected pool recovers");
    } catch (e) {
      if (await open()) throw e; // otherwise someone else was faster
    }
  }
  check((await statusOf("protected")) <= 1, "the protected pool is not lending at the start");
}

// ---------------------------------------------------------------- recorded phases
function update(change: () => void): void {
  Object.assign(rec, loadRecord());
  change();
  saveRecord(rec);
}
const setup = (sent: Sent, why: string) => {
  const tx = keep(sent, why);
  update(() => (rec.twins!.setup ??= []).push(tx));
};

async function story(): Promise<void> {
  const keys = loadKeys();
  update(() => {
    Object.assign(rec.twins!, { steps: [], setup: [], summary: undefined });
  });
  const log = async (
    part: TwinStep["part"],
    p: TwinStep["pool"],
    step: string,
    expected: string,
    observed: string,
    sent: Sent,
    more: { error?: string; loan?: number } = {},
  ) => {
    const tx = keep(sent);
    check(
      tx.ok === !more.error && (!more.error || tx.error === more.error),
      `${step}: ${tx.hash} ${tx.ok ? "succeeded" : `failed with ${tx.error}`}`,
    );
    const s = p === "both" ? null : await statusOf(p);
    const pool_status = s === null ? "" : `${s} ${POOL_STATUS[s]}`;
    update(() =>
      rec.twins!.steps!.push({
        part,
        pool: p,
        step,
        expected,
        observed,
        pool_status,
        tx,
        ...(more.loan !== undefined && { loan: more.loan }),
      }),
    );
    console.log(
      `[${p}] ${step}\n  ${observed} ${pool_status} ${tx.ok ? "success" : `FAILED (${tx.error})`} ${tx.hash}`,
    );
  };
  await quiet(keys.anyone, setup);
  const attacker = { control: await wallet(), protected: await wallet() };
  for (const p of ["control", "protected"] as const)
    await log(
      "attack",
      p,
      "Attacker supplies the same collateral",
      "works",
      "supplied",
      await send(attacker[p], p, pledge),
    );

  await log(
    "attack",
    "both",
    "Bad price published once, on the feed both pools read: 106.74 after 1.057",
    "accepted",
    "price stored",
    await stage(keys.anyone, true),
  );
  // All three loans would go through now. Sign them before the freeze, so that the refusals are real transactions.
  const me = attacker.protected;
  const first = BigInt((await chain.server.getAccount(me.publicKey())).sequenceNumber());
  const signed = [];
  for (const i of loans.keys()) {
    const args = submitArgs(me, [loan(i)]);
    signed.push(
      await presign(chain, me, pools.protected, "submit", args, [{ fn: "submit", args }], String(first + BigInt(i))),
    );
  }
  await log(
    "attack",
    "protected",
    "Trigger, sent by an outsider",
    "pool goes to Admin_On_Ice",
    "frozen",
    await chain.invoke(keys.anyone, engine, "trigger", target),
  );
  for (const [i, l] of loans.entries()) {
    const what = `February loan ${i + 1} of ${loans.length}: ${Number(l.amount) / 1e7} ${l.symbol}`;
    await log("attack", "control", what, "nothing stops it", "LENT", await send(attacker.control, "control", loan(i)), {
      loan: i,
    });
    await log("attack", "protected", what, "refused", "REFUSED", await chain.submit(signed[i]), {
      loan: i,
      error: INVALID_POOL_STATUS,
    });
  }

  // ---- a real move that must not stop anyone
  await quiet(keys.anyone, setup);
  const user = await wallet();
  for (const p of ["control", "protected"] as const)
    await log("honest", p, "An ordinary user supplies collateral", "works", "supplied", await send(user, p, pledge));
  const now = BigInt(await chainTime(chain));
  const last = (await chain.view<{ timestamp: bigint }>(feed, "lastprice", { asset: stellarAsset(asset) })).timestamp;
  await log(
    "honest",
    "both",
    "A large but ordinary move, 6.9% in one round: 1.13 after 1.057",
    "accepted",
    "price stored",
    await chain.invoke(keys.deployer, feed, "set_price", {
      asset: stellarAsset(asset),
      price: HONEST,
      timestamp: now > last ? now : last + 1n,
    }),
  );
  const reads = ["check", "mode", "open_incident"].map((fn) => ({ fn, args: target }));
  await log(
    "honest",
    "protected",
    "Trigger after the ordinary move, sent by an outsider",
    "refused, nothing stored",
    "NotTripped: 6.9% is under the limit of 7.5%",
    await chain.submit(await presign(chain, keys.anyone, engine, "trigger", target, reads)),
    { error: `contract #${POLICY_ERROR.NotTripped}` },
  );
  for (const p of ["control", "protected"] as const)
    await log(
      "honest",
      p,
      "The user borrows 10 sUSDC",
      "works",
      "LENT",
      await send(user, p, { address: c("token_usdc"), amount: 10n * UNIT, request_type: RequestType.Borrow }),
    );
  await quiet(keys.anyone, setup);

  const sum = (p: TwinPool, ok: boolean) =>
    rec.twins!.steps!.filter((s) => s.part === "attack" && s.pool === p && s.loan !== undefined && s.tx.ok === ok);
  const row = (p: TwinPool) => ({
    lent_usd: round(sum(p, true)),
    refused_usd: round(sum(p, false)),
    lent: sum(p, true).map((s) => s.tx.hash),
    refused: sum(p, false).map((s) => s.tx.hash),
  });
  const round = (steps: TwinStep[]) => Math.round(steps.reduce((n, s) => n + loans[s.loan!].usd, 0) * 100) / 100;
  update(() => {
    rec.twins!.summary = { control: row("control"), protected: row("protected") };
  });
  console.table(
    Object.fromEntries(
      Object.entries(rec.twins!.summary!).map(([p, r]) => [
        p,
        { "lent USD": r.lent_usd, "refused USD": r.refused_usd },
      ]),
    ),
  );
}

// ---------------------------------------------------------------- race
/** Its own process, so it knows nothing about when the price will come. Signs all three loans as one transaction in advance and sends it on sight. */
async function attacker(): Promise<void> {
  const me = await wallet();
  await send(me, "protected", pledge);
  const all = submitArgs(
    me,
    loans.map((_, i) => loan(i)),
  );
  // Tiny loans of the same tokens touch the same entries and work at the normal price.
  const tiny = submitArgs(
    me,
    loans.map((_, i) => ({ ...loan(i), amount: 1_000n })),
  );
  const tx = await presign(chain, me, pools.protected, "submit", all, [{ fn: "submit", args: tiny }]);
  console.log(JSON.stringify({ ready: me.publicKey() }));
  for (;;) {
    const seen = await chain.view<{ price: bigint }>(feed, "lastprice", { asset: stellarAsset(asset) });
    if (seen.price > 10n ** 15n) break;
    await sleep(100);
  }
  const { hash } = await chain.server.sendTransaction(tx);
  console.log(JSON.stringify({ sent: hash }));
  await chain.submit(tx); // waits, and sends it again if it got lost
  console.log(JSON.stringify({ done: hash }));
}

async function race(count: number): Promise<void> {
  const keys = loadKeys();
  const exe = process.env.FIREBREAK_BOT;
  if (!exe) throw new Error("set FIREBREAK_BOT to the built firebreak-watcher");
  await fund(chain, keys.bot.publicKey());
  await quiet(keys.anyone, setup);
  update(() => {
    rec.twins!.race = {
      rules:
        "Attacker and bot are separate processes that only read the chain. The attacker looks about every 0.1 s and has already signed all three loans as one transaction. " +
        "The bot is the released one with its default settings: it looks four times a second, then simulates and signs, and sends one trigger. Both bid the same fee. All or nothing in each round. " +
        "Not tested: an attacker who knows the moment in advance and lands in the same ledger as the price. No bot can stop that one.",
      rounds: [],
      firebreak_won: 0,
      attacker_won: 0,
      lent_usd: 0,
    };
  });
  const bot = spawn(exe, ["run", "--policy", engine, "--watch", `${pools.protected}:${asset}`], {
    env: { ...process.env, FIREBREAK_BOT_SECRET: keys.bot.secret() },
  });
  const seen: { event: string; tx?: string; status?: string }[] = [];
  let stopped: string | null = null;
  bot.on("error", (e) => {
    stopped = String(e);
  });
  bot.on("exit", (code) => {
    stopped ??= `exit ${code}`;
  });
  bot.stderr.on("data", (d) => process.stderr.write(`bot: ${d}`));
  createInterface({ input: bot.stdout }).on("line", (l) => {
    seen.push(JSON.parse(l));
  });
  const until = async <T>(
    what: string,
    get: () => T | undefined | false | Promise<T | undefined | false>,
    seconds: number,
  ): Promise<T> => {
    for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
      if (stopped) throw new Error(`the bot stopped: ${stopped}`);
      const v = await get();
      if (v) return v;
      await sleep(500);
    }
    throw new Error(`${what}: nothing after ${seconds} s`);
  };
  try {
    for (let i = 1; i <= count; i++) {
      setup(await stage(keys.anyone, false), "fresh normal prices before a race");
      const said: { ready?: string; sent?: string; done?: string } = {};
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "attacker"], {
        stdio: ["ignore", "pipe", "inherit"],
      });
      let gone = false;
      child.on("exit", () => {
        gone = true;
      });
      createInterface({ input: child.stdout }).on("line", (l) => {
        Object.assign(said, JSON.parse(l));
      });
      await until(
        "the attacker getting ready",
        () => said.ready || (gone && Promise.reject(new Error("the attacker stopped"))),
        120,
      );
      const from = seen.length;
      await sleep(5_000 + Math.random() * 15_000);
      const price = keep(await stage(keys.anyone, true), "bad price for a race");
      await until("the attack", () => said.done, 330);
      const line = await until(
        "the trigger",
        () => seen.slice(from).find((l) => l.event === "trigger" && l.tx && l.status === "SUCCESS"),
        60,
      );
      const [b, t] = [await chain.lookup(said.done!), await chain.lookup(line.tx!)];
      const [borrow, trigger] = [keep(b, "all three loans in one transaction, by the attacker"), keep(t, "by the bot")];
      check(borrow.ok || borrow.error === INVALID_POOL_STATUS, `the attack failed for another reason: ${borrow.error}`);
      const seconds = (x: TxEntry) => (Date.parse(x.closed_at) - Date.parse(price.closed_at)) / 1000;
      const order = (s: Sent) => (s.raw as unknown as { applicationOrder: number }).applicationOrder;
      const r: RaceRound = {
        price,
        borrow,
        trigger,
        winner: borrow.ok ? "attacker" : "firebreak",
        lent_usd: borrow.ok ? Math.round(loans.reduce((n, l) => n + l.usd, 0) * 100) / 100 : 0,
        borrow_seconds: seconds(borrow),
        trigger_seconds: seconds(trigger),
        borrow_order: order(b),
        trigger_order: order(t),
      };
      update(() => {
        const all = rec.twins!.race!;
        all.rounds.push(r);
        all[`${r.winner}_won`]++;
        all.lent_usd = Math.round((all.lent_usd + r.lent_usd) * 100) / 100;
      });
      console.log(
        `race ${i}: ${r.winner} won. borrow +${r.borrow_seconds} s (#${r.borrow_order}, ledger ${borrow.ledger}), trigger +${r.trigger_seconds} s (#${r.trigger_order}, ledger ${trigger.ledger}), lent ${r.lent_usd} USD`,
      );
      setup(await stage(keys.anyone, false), "normal prices after a race");
      await until(
        "the bot recovering the pool",
        async () => !(await open()) && (await statusOf("protected")) <= 1,
        120,
      );
    }
  } finally {
    bot.kill();
  }
  const { firebreak_won, attacker_won, lent_usd } = rec.twins!.race!;
  console.log({ firebreak_won, attacker_won, lent_usd });
}

// ---------------------------------------------------------------- try
/** For a judge: two new wallets from friendbot, one per pool, the same attack on both. Saves nothing. */
async function tryIt(): Promise<void> {
  const started = Date.now();
  const say = (s: string) => console.log(`${String(Math.round((Date.now() - started) / 1000)).padStart(4)} s  ${s}`);
  say("two new wallets from friendbot");
  const [a, b] = await Promise.all([wallet(), wallet()]);
  await quiet(b, (s, why) => say(`${why}  ${txLink(s.hash)}`));
  await Promise.all([send(a, "control", pledge), send(b, "protected", pledge)]);
  say(`each supplied ${Number(collateral) / 1e7} XLM as collateral, one per pool`);
  say(`bad price, once, for both pools  ${txLink((await stage(b, true)).hash)}`);
  const all = loans.map((_, i) => loan(i));
  const args = submitArgs(b, all);
  const next = String(BigInt((await chain.server.getAccount(b.publicKey())).sequenceNumber()) + 1n);
  const blocked = await presign(chain, b, pools.protected, "submit", args, [{ fn: "submit", args }], next); // after the trigger
  const [lent] = await Promise.all([
    send(a, "control", ...all),
    chain
      .invoke(b, engine, "trigger", target)
      .then((t) => say(`you triggered Firebreak on the protected pool  ${txLink(t.hash)}`)),
  ]);
  const refused = await chain.submit(blocked);
  const error = onChainError(refused.raw.diagnosticEventsXdr ?? []);
  const usd = `${Math.round(loans.reduce((n, l) => n + l.usd, 0)).toLocaleString("en-US")} USD`;
  console.log(
    `\n  without Firebreak: ${lent.ok ? `LENT ${usd}` : "refused"}  ${txLink(lent.hash)}\n  with Firebreak:    ${refused.ok ? `LENT ${usd}` : `REFUSED ${usd} (${error})`}  ${txLink(refused.hash)}\n`,
  );
  await quiet(b, (s, why) => say(`${why}  ${txLink(s.hash)}`));
  say(
    `the protected pool lends again: 10 sUSDC  ${txLink((await send(b, "protected", { address: c("token_usdc"), amount: 10n * UNIT, request_type: RequestType.Borrow })).hash)}`,
  );
  console.log(
    `\n${rec.twins!.scale}\nThe prices are invented. The attack is February's: a collateral price of 106.74 instead of 1.057.`,
  );
}

const phase = process.argv[2] ?? "story";
if (phase === "story") await story();
else if (phase === "race") await race(Number(process.argv[3] ?? 5));
else if (phase === "attacker") await attacker();
else if (phase === "try") await tryIt();
else throw new Error("usage: twins.ts [story] | race [rounds] | attacker | try");
