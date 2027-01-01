// owner-delay v4 on the test network: the owner delay's own admin changes only through a queued set_admin, which waits the delay.
// A fresh Blend pool with a fresh admin, then `install-lock.ts --owner-delay 60 --grace 300` with a fresh 2-of-3 multisig account as the owner delay's admin.
// Then: set_admin to a second fresh 2-of-3 multisig queued by the first, run at once (fails, TooEarly) and after the delay (passes, the stored admin
// reads back as the second); the first multisig, signing as itself, queues a set_policy (fails); the second queues one (passes) and it runs after the
// delay (passes, the engine reads the new band). Everything goes into deployments/testnet-owner-delay-v4.json, a saved copy of every transaction into deployments/evidence.
//   node scripts/owner-delay-v4.ts
// All keys are made here and forgotten at the end. The pool comes from the Blend factory and test price sources of deployments/testnet-test-pool.json.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  Address,
  Chain,
  Keypair,
  Operation,
  PASSPHRASE,
  TESTNET_BID,
  TESTNET_HORIZON,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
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
  waitUntil,
  type Role,
  type TxEntry,
} from "./lib.ts";

const FILE = join(DEPLOYMENTS, "testnet-owner-delay-v4.json");
const DELAY = 60,
  GRACE = 300,
  THRESHOLD = 2; // seconds: test values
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
  poolAdmin = Keypair.random();
const [oldAdmin, newAdmin] = [Keypair.random(), Keypair.random()];
const [oldSigners, newSigners] = [oldAdmin, newAdmin].map(() => [1, 2, 3].map(() => Keypair.random()));
await chain.assertTestnet();
for (const k of [maker, poolAdmin, oldAdmin, newAdmin]) await fund(chain, k.publicKey());

const before: Record<string, TxEntry> = {},
  checks: Record<string, TxEntry> = {};
const save = (into: Record<string, TxEntry>, name: string, sent: Sent, note?: string) => {
  into[name] = keep(sent, note);
  console.log(
    `  ${name.padEnd(28)} ${sent.ok ? "ok    " : "FAILED"} ${sent.hash}${into[name].error ? ` ${into[name].error}` : ""}`,
  );
  return sent;
};

/** 1. Each admin is a 2-of-3 multisig account: its own key weight 0, three signers of weight 1, all thresholds 2. */
async function multisigOf(admin: Keypair, signers: Keypair[], name: string) {
  const builder = new TransactionBuilder(await chain.server.getAccount(admin.publicKey()), {
    fee: String(TESTNET_BID),
    networkPassphrase: PASSPHRASE,
  }).setTimeout(300);
  for (const s of signers)
    builder.addOperation(Operation.setOptions({ signer: { ed25519PublicKey: s.publicKey(), weight: 1 } }));
  builder.addOperation(
    Operation.setOptions({
      masterWeight: 0,
      lowThreshold: THRESHOLD,
      medThreshold: THRESHOLD,
      highThreshold: THRESHOLD,
    }),
  );
  const setup = builder.build();
  setup.sign(admin);
  need(
    save(
      before,
      name,
      await chain.submit(setup),
      "three signers of weight 1, the account's own key 0, all thresholds 2",
    ).ok,
    "the multisig was not set up",
  );
  const seen = await (await fetch(`${TESTNET_HORIZON}/accounts/${admin.publicKey()}`)).json();
  const weight = (key: string) => seen.signers.find((s: { key: string }) => s.key === key)?.weight;
  const m = {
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
    m.master_weight === 0 && signers.every((s) => weight(s.publicKey()) === 1) && m.thresholds.med === THRESHOLD,
    `the account is not 2 of 3: ${JSON.stringify(seen.signers)}`,
  );
  return m;
}
const multisig = {
  old_admin: await multisigOf(oldAdmin, oldSigners, "set_options_old_admin"),
  new_admin: await multisigOf(newAdmin, newSigners, "set_options_new_admin"),
};

// 2. A fresh pool in Setup whose admin is a fresh key, with XLM and USDC, as scripts/test-pool.ts makes one.
const made = save(
  before,
  "deploy_pool",
  await chain.invoke(poolAdmin, there.pool_factory, "deploy", {
    admin: poolAdmin.publicKey(),
    name: "owner-delay v4",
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

// 3. install-lock itself, as anybody would run it, with the pool's admin key and two of the first multisig's three signers.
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
  oldAdmin.publicKey(),
  "--record",
  "deployments/testnet-owner-delay-v4.json",
];
console.log(`\nnode ${command.join(" ")}`);
execFileSync(process.execPath, command, {
  cwd: ROOT,
  stdio: "inherit",
  env: {
    ...process.env,
    FIREBREAK_SECRET: poolAdmin.secret(),
    FIREBREAK_DELAY_SIGNERS: oldSigners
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

/** The owner delay's admin as stored in its instance storage, under Key::Admin: v4 has no getter for it. */
const delayAdmin = async () => {
  const { val } = await chain.server.getContractData(
    delayId,
    xdr.ScVal.scvLedgerKeyContractInstance(),
    rpc.Durability.Persistent,
  );
  const { instance } = (val as unknown as { contractData: xdr.ContractDataEntry }).contractData.val as unknown as {
    instance: { storage: { key: xdr.ScVal; val: xdr.ScVal }[] | null };
  };
  return scValToNative(
    (instance.storage ?? []).find((m) => JSON.stringify(scValToNative(m.key)) === '["Admin"]')!.val,
  ) as string;
};
const rec = {
  ...installed,
  note: `A fresh Blend pool whose admin role went to a fresh lock v3 through install-lock.ts --owner-delay ${DELAY} --grace ${GRACE}. The lock's owner and the policy engine's DAO and guardian are one owner-delay v4 contract whose admin was a fresh 2-of-3 multisig account (old_admin). The checks after it: set_admin to a second fresh 2-of-3 multisig (new_admin), queued by old_admin with two signatures, cannot run before the delay and runs after it; then old_admin, two of its signers signing for it, cannot queue a set_policy, and new_admin queues one that runs after the delay. delay_admin is the admin read from the owner delay's storage. All keys were made in the run and never saved.`,
  accounts: {
    maker: maker.publicKey(),
    pool_admin: poolAdmin.publicKey(),
    old_admin: oldAdmin.publicKey(),
    new_admin: newAdmin.publicKey(),
  },
  multisig,
  views,
  before_install: before,
  checks,
  delay_admin: {} as Record<string, string>,
  policy_band_bps: {} as Record<string, number>,
};
const keep_ = () => saveRecord(rec, FILE);
rec.delay_admin.after_install = await delayAdmin();
need(
  rec.delay_admin.after_install === oldAdmin.publicKey(),
  `the owner delay's admin is ${rec.delay_admin.after_install}`,
);
keep_();

const keysOf = (signers: Keypair[]) =>
  ({ anyone: maker, signer1: signers[0], signer2: signers[1], signer3: signers[2] }) as Record<Role, Keypair>;
const [oldKeys, newKeys] = [keysOf(oldSigners), keysOf(newSigners)];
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
const setAdmin = { target: { tag: "Delay" }, name: "set_admin", args: [new Address(newAdmin.publicKey()).toScVal()] };
const runsAt = async (id: number) => Number((await chain.view<{ runs_at: bigint }>(delayId, "get", { id })).runs_at);
rec.policy_band_bps.after_install = await band();

// 4. set_admin to the second multisig, queued by the first with two signatures: run at once (fails, TooEarly #2), after the delay (passes).
const id = await chain.view<number>(delayId, "next");
need(
  save(
    checks,
    "queue_set_admin",
    await sendForMultisig(chain, oldKeys, delayId, "queue", { call: setAdmin }, 2),
    "set_admin(new_admin), signed by two of old_admin's three signers",
  ).ok,
  "set_admin was not queued",
);
const early = save(
  checks,
  "run_set_admin_early",
  await chain.submit(await presign(chain, maker, delayId, "run", { id }, [{ fn: "get", args: { id } }])),
  "run at once, before the delay",
);
need(
  !early.ok && checks.run_set_admin_early.error === "contract #2",
  `the early run was not refused as TooEarly: ${early.hash}`,
);
rec.delay_admin.after_early_run = await delayAdmin();
need(rec.delay_admin.after_early_run === oldAdmin.publicKey(), "the admin changed before the delay");
keep_();
await waitUntil(chain, await runsAt(id));
const run = save(
  checks,
  "run_set_admin",
  await chain.send(maker, await chain.callOp(delayId, "run", { id }), "run"),
  "run by an account that is not an admin, after the delay",
);
rec.delay_admin.after_run = await delayAdmin();
need(
  run.ok && rec.delay_admin.after_run === newAdmin.publicKey(),
  `the run after the delay did not change the admin: ${run.hash}`,
);
keep_();

// 5. The old admin, two of its signers signing for it, queues a set_policy: refused, the owner delay asks for the new admin.
const next = await chain.view<number>(delayId, "next");
const old = save(
  checks,
  "queue_set_policy_old_admin",
  await sendForMultisig(
    chain,
    oldKeys,
    delayId,
    "queue",
    { call: await engineCall(700) },
    2,
    undefined,
    oldAdmin.publicKey(),
  ),
  "old_admin signs for itself with two of its three signers",
);
need(!old.ok && (await chain.view(delayId, "next")) === next, `the old admin queued: ${old.hash}`);
keep_();

// 6. The new admin queues the same set_policy with two signatures, and anybody runs it after the delay.
need(
  save(
    checks,
    "queue_set_policy_new_admin",
    await sendForMultisig(chain, newKeys, delayId, "queue", { call: await engineCall(700) }, 2),
    "signed by two of new_admin's three signers",
  ).ok,
  "the new admin could not queue",
);
await waitUntil(chain, await runsAt(next));
const ran = save(
  checks,
  "run_set_policy",
  await chain.send(maker, await chain.callOp(delayId, "run", { id: next }), "run"),
  "run by an account that is not an admin, after the delay",
);
rec.policy_band_bps.after_run = await band();
need(ran.ok && rec.policy_band_bps.after_run === 700, `the run after the delay did not set the policy: ${ran.hash}`);
keep_();
console.log(
  `set_admin: early run refused, run after ${DELAY} s made ${newAdmin.publicKey()} the admin; the old admin's queue refused; the new admin's set_policy ran, band 700. ${FILE}`,
);
