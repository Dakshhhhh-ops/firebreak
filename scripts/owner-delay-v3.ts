// owner-delay v3 on the test network: the owner delay owns the lock and the policy engine, and a queued call expires.
// A fresh Blend pool with a fresh admin, then `install-lock.ts --owner-delay 60 --grace 300` with a fresh 2-of-3 multisig account as the owner delay's admin:
// the engine is created with the owner delay as its DAO and guardian, and set_policy, set_rule and install are queued there and run after the wait.
// Then: the pool's admin (the engine's DAO before v3) calls set_policy on the engine directly (fails); a set_policy queued with one signature (fails)
// and two (passes), run at once (fails) and after the delay (passes, the engine reads the new band); another set_policy queued and run after its
// grace (fails, Expired) and cancelled (passes). Everything goes into deployments/testnet-owner-delay-v3.json, a saved copy of every transaction into deployments/evidence.
//   node scripts/owner-delay-v3.ts
// All keys are made here and forgotten at the end. The pool comes from the Blend factory and test price sources of deployments/testnet-test-pool.json.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  Chain,
  Keypair,
  Operation,
  PASSPHRASE,
  TESTNET_BID,
  TESTNET_HORIZON,
  TransactionBuilder,
  type Sent,
} from "../packages/sdk/src/index.ts";
import { doorPolicy } from "./door-lib.ts";
import {
  DEPLOYMENTS,
  ROOT,
  fund,
  keep,
  loadRecord,
  presign,
  saveRecord,
  sendForMultisig,
  signWith,
  allowanceLike,
  waitUntil,
  type Role,
  type TxEntry,
} from "./lib.ts";

const FILE = join(DEPLOYMENTS, "testnet-owner-delay-v3.json");
const DELAY = 60,
  GRACE = 300,
  THRESHOLD = 2; // seconds: test values, short so that the expiry can be seen
const there = loadRecord<{ contracts: Record<string, string> }>(join(DEPLOYMENTS, "testnet-test-pool.json"))!.contracts;
const example = JSON.parse(readFileSync(join(ROOT, "examples", "new-pool.json"), "utf8")) as {
  pool: Record<string, unknown>;
  assets: { symbol: string; reserve: Record<string, unknown> }[];
};
const need = (ok: unknown, why: string): void => {
  if (!ok) throw new Error(why);
};

const chain = new Chain(),
  maker = Keypair.random(),
  poolAdmin = Keypair.random(),
  admin = Keypair.random(),
  signers = [1, 2, 3].map(() => Keypair.random());
await chain.assertTestnet();
for (const k of [maker, poolAdmin, admin]) await fund(chain, k.publicKey());

const before: Record<string, TxEntry> = {},
  checks: Record<string, TxEntry> = {};
const save = (into: Record<string, TxEntry>, name: string, sent: Sent, note?: string) => {
  into[name] = keep(sent, note);
  console.log(
    `  ${name.padEnd(28)} ${sent.ok ? "ok    " : "FAILED"} ${sent.hash}${into[name].error ? ` ${into[name].error}` : ""}`,
  );
  return sent;
};

// 1. The owner delay's admin is a 2-of-3 multisig account: its own key weight 0, three signers of weight 1, all thresholds 2.
const builder = new TransactionBuilder(await chain.server.getAccount(admin.publicKey()), {
  fee: String(TESTNET_BID),
  networkPassphrase: PASSPHRASE,
}).setTimeout(300);
for (const s of signers)
  builder.addOperation(Operation.setOptions({ signer: { ed25519PublicKey: s.publicKey(), weight: 1 } }));
builder.addOperation(
  Operation.setOptions({ masterWeight: 0, lowThreshold: THRESHOLD, medThreshold: THRESHOLD, highThreshold: THRESHOLD }),
);
const setup = builder.build();
setup.sign(admin);
need(
  save(
    before,
    "set_options",
    await chain.submit(setup),
    "three signers of weight 1, the account's own key 0, all thresholds 2",
  ).ok,
  "the multisig was not set up",
);
const seen = await (await fetch(`${TESTNET_HORIZON}/accounts/${admin.publicKey()}`)).json();
const weight = (key: string) => seen.signers.find((s: { key: string }) => s.key === key)?.weight;
const multisig = {
  account: admin.publicKey(),
  signers: signers.map((s) => s.publicKey()),
  master_weight: weight(admin.publicKey()),
  thresholds: {
    low: seen.thresholds.low_threshold,
    med: seen.thresholds.med_threshold,
    high: seen.thresholds.high_threshold,
  },
};
need(
  multisig.master_weight === 0 &&
    signers.every((s) => weight(s.publicKey()) === 1) &&
    multisig.thresholds.med === THRESHOLD,
  `the account is not 2 of 3: ${JSON.stringify(seen.signers)}`,
);

// 2. A fresh pool in Setup whose admin is a fresh key, with XLM and USDC, as scripts/test-pool.ts makes one.
const made = save(
  before,
  "deploy_pool",
  await chain.invoke(poolAdmin, there.pool_factory, "deploy", {
    admin: poolAdmin.publicKey(),
    name: "owner-delay v3",
    salt: randomBytes(32),
    oracle: there.price_source,
    backstop_take_rate: example.pool.backstop_take_rate as number,
    max_positions: example.pool.max_positions as number,
    min_collateral: BigInt(example.pool.min_collateral as string),
  }),
  "Blend's factory makes the pool, in Setup",
);
const pool = String(made.value);
for (const [index, [symbol, token]] of [
  ["XLM", there.xlm],
  ["USDC", there.usdc],
].entries()) {
  const metadata = { ...example.assets.find((a) => a.symbol === symbol)!.reserve, index };
  need(
    save(
      before,
      `queue_set_reserve_${symbol}`,
      await chain.invoke(poolAdmin, pool, "queue_set_reserve", { asset: token, metadata }),
    ).ok,
    `${symbol} was not announced`,
  );
  need(
    save(before, `set_reserve_${symbol}`, await chain.invoke(maker, pool, "set_reserve", { asset: token })).ok,
    `${symbol} was not added`,
  );
}

// 3. install-lock itself, as anybody would run it, with the pool's admin key and two of the three signers.
const command = [
  "scripts/install-lock.ts",
  "--pool",
  pool,
  "--second",
  there.second_price_source,
  "--owner-delay",
  String(DELAY),
  "--grace",
  String(GRACE),
  "--delay-admin",
  admin.publicKey(),
  "--record",
  "deployments/testnet-owner-delay-v3.json",
];
console.log(`\nnode ${command.join(" ")}`);
execFileSync(process.execPath, command, {
  cwd: ROOT,
  stdio: "inherit",
  env: {
    ...process.env,
    FIREBREAK_SECRET: poolAdmin.secret(),
    FIREBREAK_DELAY_SIGNERS: signers
      .slice(0, 2)
      .map((s) => s.secret())
      .join(","),
  },
});
const installed = loadRecord<
  { contracts: { engine: string; lock: string; owner_delay: string }; transactions: object[] } & Record<string, unknown>
>(FILE)!;
const { engine, lock, owner_delay: delayId } = installed.contracts;
const views = {
  engine_dao: await chain.view<string>(engine, "dao"),
  engine_guardian: await chain.view<string>(engine, "guardian"),
  lock_owner: await chain.view<string>(lock, "owner"),
  pool_admin: await chain.view<string>(pool, "get_admin"),
  lock_installed: await chain.view<boolean>(lock, "installed"),
};
need(
  views.engine_dao === delayId &&
    views.engine_guardian === delayId &&
    views.lock_owner === delayId &&
    views.pool_admin === lock &&
    views.lock_installed,
  `not as planned: ${JSON.stringify(views)}`,
);
const rec = {
  ...installed,
  note: `A fresh Blend pool whose admin role went to a fresh lock v3 through install-lock.ts --owner-delay ${DELAY} --grace ${GRACE}. The lock's owner and the policy engine's DAO and guardian are one owner-delay v3 contract whose admin is a fresh 2-of-3 multisig account: set_policy, set_rule and install were queued with two signatures and run after the delay. The checks after it: the engine refuses set_policy from the pool's admin; a set_policy for the engine needs two signatures to be queued, cannot run before the delay, runs after it, and is refused once its grace is over. All keys were made in the run and never saved.`,
  accounts: { maker: maker.publicKey(), pool_admin: poolAdmin.publicKey(), owner_delay_admin: admin.publicKey() },
  multisig,
  views,
  before_install: before,
  checks,
  policy_band_bps: {} as Record<string, number>,
};
const keep_ = () => saveRecord(rec, FILE);
keep_();

const keys = { anyone: maker, signer1: signers[0], signer2: signers[1], signer3: signers[2] } as Record<Role, Keypair>;
const band = async () =>
  (await chain.view<{ band_bps: number }>(engine, "policy", { pool, asset: there.xlm })).band_bps;
const setPolicy = (band_bps: number) => ({
  pool,
  asset: there.xlm,
  policy: doorPolicy(
    there.price_source,
    there.xlm,
    [{ source: { Sep40: [there.second_price_source, { Stellar: there.xlm }] }, max_age: 1800 }],
    { band_bps, require_ref: true, min_history: 18 },
  ),
});
const engineCall = async (band_bps: number) => ({
  target: { tag: "Engine" },
  name: "set_policy",
  args: (await chain.spec(engine)).funcArgsToScVals("set_policy", setPolicy(band_bps)),
});
rec.policy_band_bps.after_install = await band();

// 4. The pool's admin, the engine's DAO before v3, sends set_policy to the engine itself, signed as the sender. The footprint is that of the same call
//    simulated, so the refusal is the engine's: its DAO is the owner delay.
const direct = save(
  checks,
  "set_policy_direct",
  await chain.submit(
    await signWith(
      chain,
      poolAdmin,
      engine,
      "set_policy",
      setPolicy(700),
      await allowanceLike(chain, poolAdmin.publicKey(), engine, [{ fn: "set_policy", args: setPolicy(700) }]),
      undefined,
      0,
      true,
    ),
  ),
  "the pool's admin calls set_policy on the engine directly",
);
need(
  !direct.ok && (await band()) === rec.policy_band_bps.after_install,
  `the engine took set_policy from the pool's admin: ${direct.hash}`,
);
keep_();

// 5. set_policy for the engine, through the owner delay: one signature (fails), two (passes), run at once (fails, TooEarly #2), after the delay (passes).
const next = await chain.view<number>(delayId, "next");
const one = save(
  checks,
  "queue_set_policy_1_of_3",
  await sendForMultisig(chain, keys, delayId, "queue", { call: await engineCall(700) }, 1),
  "signed by one of the three signers",
);
need(!one.ok && (await chain.view(delayId, "next")) === next, `one signature queued: ${one.hash}`);
const two = save(
  checks,
  "queue_set_policy_2_of_3",
  await sendForMultisig(chain, keys, delayId, "queue", { call: await engineCall(700) }, 2),
  "signed by two of the three signers",
);
const q = await chain.view<{ runs_at: bigint; expires_at: bigint }>(delayId, "get", { id: next });
need(two.ok && q && Number(q.expires_at - q.runs_at) === GRACE, `two signatures did not queue: ${two.hash}`);
const early = save(
  checks,
  "run_set_policy_early",
  await chain.submit(await presign(chain, maker, delayId, "run", { id: next }, [{ fn: "get", args: { id: next } }])),
  "run at once, before the delay",
);
need(
  !early.ok && checks.run_set_policy_early.error === "contract #2",
  `the early run was not refused as TooEarly: ${early.hash}`,
);
rec.policy_band_bps.after_early_run = await band();
keep_();
await waitUntil(chain, Number(q.runs_at));
const late = save(
  checks,
  "run_set_policy",
  await chain.send(maker, await chain.callOp(delayId, "run", { id: next }), "run"),
  "run by an account that is not the admin, after the delay",
);
rec.policy_band_bps.after_run = await band();
need(late.ok && rec.policy_band_bps.after_run === 700, `the run after the delay did not set the policy: ${late.hash}`);
keep_();

// 6. Another set_policy, queued with two signatures and left past its grace: run fails with Expired (#9). Cancel still works.
const stale = next + 1;
need(
  save(
    checks,
    "queue_set_policy_stale",
    await sendForMultisig(chain, keys, delayId, "queue", { call: await engineCall(745) }, 2),
    "signed by two; left to expire",
  ).ok,
  "the second set_policy was not queued",
);
const s = await chain.view<{ runs_at: bigint; expires_at: bigint }>(delayId, "get", { id: stale });
console.log(`  waiting ${Number(s.expires_at) + 1 - Math.floor(Date.now() / 1000)} s for the grace to end`);
await waitUntil(chain, Number(s.expires_at) + 1);
const expired = save(
  checks,
  "run_set_policy_expired",
  await chain.submit(await presign(chain, maker, delayId, "run", { id: stale }, [{ fn: "get", args: { id: stale } }])),
  `run ${GRACE} s after runs_at and later: after its grace`,
);
need(
  !expired.ok && checks.run_set_policy_expired.error === "contract #9",
  `the stale run was not refused as Expired: ${expired.hash}`,
);
rec.policy_band_bps.after_expired_run = await band();
const cancel = save(
  checks,
  "cancel_set_policy_stale",
  await sendForMultisig(chain, keys, delayId, "cancel", { id: stale }, 2),
  "the stale call cancelled, two signatures",
);
need(
  cancel.ok &&
    (await chain.view(delayId, "get", { id: stale })) == null &&
    rec.policy_band_bps.after_expired_run === 700,
  `the stale call was not cancelled: ${cancel.hash}`,
);
keep_();
console.log(
  `engine DAO and guardian: the owner delay; direct set_policy refused; one signature refused, two queued; early run refused; run after ${DELAY} s set band 700; run after the grace refused (Expired); cancelled. ${FILE}`,
);
