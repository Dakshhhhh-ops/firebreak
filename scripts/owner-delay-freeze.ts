// freeze of contracts/owner-delay on the test network, on a real pool: a fresh Blend pool, a fresh lock v3 owned by a fresh owner-delay whose admin
// is a 2-of-3 multisig account, the pool's admin offering its role to the lock, the install queued (one signature, then two), run at once (it
// must fail) and after the delay (it must pass: the lock is the pool's admin). Then freeze(2) with one signature (fails) and two (passes), the
// pool's status read back as 2, and a looser freeze refused. Nothing lifts the freeze afterwards. On a second fresh pool with its own lock and owner-delay
// (same admin), installed the same way: give_back to the multisig queued, run at once (fails) and after the delay (passes), and the multisig takes the
// role, so the pool's admin reads back as the multisig. Everything goes into deployments/testnet-owner-delay-freeze.json.
//   node scripts/owner-delay-freeze.ts
// All keys are made here and forgotten at the end. The pool comes from the Blend factory of deployments/testnet.json and reads its test feed;
// the lock borrows the engine of deployments/testnet-lock-v3.json, which install and freeze never ask.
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
  sha256,
  xdr,
  type Sent,
} from "../packages/sdk/src/index.ts";
import { CLOSED, createOp, upload } from "./door-lib.ts";
import {
  DEPLOYMENTS,
  ROOT,
  deployedAt,
  keep,
  loadRecord,
  presign,
  saveRecord,
  sendForMultisig,
  waitUntil,
  saltFor,
  type ContractEntry,
  type Role,
  type TxEntry,
} from "./lib.ts";

const FILE = join(DEPLOYMENTS, "testnet-owner-delay-freeze.json");
const THRESHOLD = 2;
const DELAY = 300; // seconds, as in scripts/owner-delay.ts: a test value
const wasm = (path: string) => readFileSync(join(ROOT, path));
const code = wasm("deployments/wasm/firebreak_door_v3.wasm"),
  delayCode = wasm("deployments/wasm/firebreak_owner_delay.wasm"),
  poolCode = wasm("vendor/blend-v2/pool.wasm");
const v3 = loadRecord<{ contracts: Record<string, ContractEntry> }>(
  join(ROOT, "deployments", "testnet-lock-v3.json"),
)!.contracts;
const blend = loadRecord()!.contracts;
if (sha256(code) !== v3.new_lock.wasm_sha256)
  throw new Error("deployments/wasm/firebreak_door_v3.wasm is not the code of lock v3");

const chain = new Chain(),
  maker = Keypair.random(),
  admin = Keypair.random(),
  poolAdmin = Keypair.random(),
  signers = [1, 2, 3].map(() => Keypair.random());
await chain.assertTestnet();
for (const k of [maker, admin, poolAdmin]) await chain.server.fundAddress(k.publicKey());

const rec = {
  network: "testnet",
  passphrase: PASSPHRASE,
  salt: randomBytes(16).toString("hex"),
  note: `Two fresh Blend pools, each with a fresh lock v3 as its admin, each lock owned by its own owner-delay contract, both with the same 2-of-3 multisig account as admin. The installs waited the delay of ${DELAY} s like every other owner call; freeze did not. The first pool (pool, lock, owner_delay) is left frozen at status 2: nothing here lifts it. The second (pool_2, lock_2, owner_delay_2) was given back to the multisig after the delay. All keys were made in the run and never saved.`,
  delay_seconds: DELAY,
  accounts: { maker: maker.publicKey(), admin: admin.publicKey(), pool_admin: poolAdmin.publicKey() },
  multisig: {} as { signers: string[]; master_weight: number; thresholds: { low: number; med: number; high: number } },
  contracts: { pool_factory: blend.pool_factory, oracle: blend.test_feed, engine: v3.engine } as Record<
    string,
    ContractEntry
  >,
  installed: {} as Record<"freeze" | "give_back", { pool_admin: string; installed: boolean; min_collateral: string }>,
  give_back: {} as {
    to: string;
    after_run: { pool_admin: string; installed: boolean; min_collateral: string };
    after_accept: { pool_admin: string };
  },
  /** The pool's status, from its get_config, before and after each freeze. */
  status: {} as Record<string, number>,
  transactions: {} as Record<string, TxEntry>,
};
const save = (name: string, sent: Sent, note?: string) => {
  rec.transactions[name] = keep(sent, note);
  saveRecord(rec, FILE);
  console.log(`  ${name.padEnd(18)} ${sent.ok ? "ok    " : "FAILED"} ${sent.hash}`);
  return sent;
};
const need = (ok: unknown, why: string): void => {
  if (!ok) throw new Error(why);
};
const status = async (pool: string) => (await chain.view<{ status: number }>(pool, "get_config")).status;

// 1. The admin account becomes a 2-of-3 multisig, as in scripts/owner-delay.ts.
const account = await chain.server.getAccount(admin.publicKey());
const builder = new TransactionBuilder(account, { fee: String(TESTNET_BID), networkPassphrase: PASSPHRASE }).setTimeout(
  300,
);
for (const s of signers)
  builder.addOperation(Operation.setOptions({ signer: { ed25519PublicKey: s.publicKey(), weight: 1 } }));
builder.addOperation(
  Operation.setOptions({ masterWeight: 0, lowThreshold: THRESHOLD, medThreshold: THRESHOLD, highThreshold: THRESHOLD }),
);
const setup = builder.build();
setup.sign(admin);
need(
  save("set_options", await chain.submit(setup), "three signers of weight 1, the account's own key 0, all thresholds 2")
    .ok,
  "the multisig was not set up",
);
const seen = await (await fetch(`${TESTNET_HORIZON}/accounts/${admin.publicKey()}`)).json();
const weight = (key: string) => seen.signers.find((s: { key: string }) => s.key === key)?.weight;
rec.multisig = {
  signers: signers.map((s) => s.publicKey()),
  master_weight: weight(admin.publicKey()),
  thresholds: {
    low: seen.thresholds.low_threshold,
    med: seen.thresholds.med_threshold,
    high: seen.thresholds.high_threshold,
  },
};
need(
  rec.multisig.master_weight === 0 &&
    signers.every((s) => weight(s.publicKey()) === 1) &&
    rec.multisig.thresholds.med === THRESHOLD,
  `the account is not 2 of 3: ${JSON.stringify(seen.signers)}`,
);

const keys = { anyone: maker, signer1: signers[0], signer2: signers[1], signer3: signers[2] } as Record<Role, Keypair>;
const salt = (what: string) => saltFor(rec.salt, what);
const idOf = (s: Buffer) => deployedAt(maker.publicKey(), s);
save(
  "upload_delay",
  await upload(chain, maker, "owner delay", delayCode),
  "contracts/owner-delay, built with stellar-cli 30.0.1",
);

/** 2. A fresh pool from Blend's factory, whose admin is a fresh key; a fresh lock v3 for it owned by the address of a fresh owner-delay; that owner-delay; the pool's offer to the lock. */
const setUp = async (tag: "" | "_2", what: string) => {
  const made = save(
    `deploy_pool${tag}`,
    await chain.invoke(poolAdmin, blend.pool_factory.id, "deploy", {
      admin: poolAdmin.publicKey(),
      name: `owner-delay ${what}`,
      salt: randomBytes(32),
      oracle: blend.test_feed.id,
      backstop_take_rate: 1_000_000,
      max_positions: 4,
      min_collateral: 10_000_000n,
    }),
    "Blend's factory makes the pool, in Setup",
  );
  const pool = String(made.value);
  rec.contracts[`pool${tag}`] = {
    id: pool,
    wasm_sha256: await chain.wasmHash(pool),
    tx: made.hash,
    note: `Real Blend v2 pool WASM from the factory in testnet.json. Its admin became lock${tag}. ${tag ? "Given back to the multisig." : "Left frozen at status 2."}`,
  };
  need(
    rec.contracts[`pool${tag}`].wasm_sha256 === sha256(poolCode),
    `${pool} runs other code than vendor/blend-v2/pool.wasm`,
  );
  const delayId = idOf(salt(`delay${tag}`));
  const lockMade = save(
    `deploy_lock${tag}`,
    await chain.send(
      maker,
      createOp(maker.publicKey(), code, salt(`lock${tag}`), { owner: delayId, pool, engine: v3.engine.id }),
      "deploy lock",
    ),
  );
  const lock = String(lockMade.value);
  rec.contracts[`lock${tag}`] = {
    id: lock,
    wasm_sha256: await chain.wasmHash(lock),
    tx: lockMade.hash,
    note: `Lock v3, unchanged, owned by owner_delay${tag}, installed on pool${tag} through the delay. Unaudited, on testnet only.`,
  };
  need(rec.contracts[`lock${tag}`].wasm_sha256 === v3.new_lock.wasm_sha256, `${lock} runs other code`);
  const delayMade = save(
    `deploy_delay${tag}`,
    await chain.send(
      maker,
      createOp(maker.publicKey(), delayCode, salt(`delay${tag}`), {
        admin: admin.publicKey(),
        lock,
        delay: BigInt(DELAY),
      }),
      "deploy delay",
    ),
  );
  need(String(delayMade.value) === delayId, `the delay contract is at ${delayMade.value}, not ${delayId}`);
  rec.contracts[`owner_delay${tag}`] = {
    id: delayId,
    wasm_sha256: await chain.wasmHash(delayId),
    tx: delayMade.hash,
    note: `contracts/owner-delay: the owner of lock${tag}. Unaudited, on testnet only.`,
  };
  need(rec.contracts[`owner_delay${tag}`].wasm_sha256 === sha256(delayCode), `${delayId} runs other code`);
  need((await chain.view(lock, "owner")) === delayId, "the lock has another owner");
  need(
    save(
      `propose_admin${tag}`,
      await chain.invoke(poolAdmin, pool, "propose_admin", { new_admin: lock }),
      "hand-over, step 1: the pool's admin offers its role to the lock",
    ).ok,
    "propose_admin failed",
  );
  return { pool, lock, delayId };
};
const A = await setUp("", "freeze"),
  B = await setUp("_2", "give back");
// The first pool leaves Setup on ice (3), so that freeze(2) is stricter.
need(
  save(
    "leave_setup",
    await chain.invoke(poolAdmin, A.pool, "set_status", { pool_status: 3 }),
    "the pool's admin sets on ice (3)",
  ).ok,
  "the pool did not leave Setup",
);
rec.status.before = await status(A.pool);
need(rec.status.before === 3, `the pool's status is ${rec.status.before}, not 3`);
saveRecord(rec, FILE);

/** Queues `call` on `delayId` with two signatures; the time it may run. */
const queue = async (name: string, delayId: string, call: { name: string; args: xdr.ScVal[] }, id: number) => {
  const two = save(
    name,
    await sendForMultisig(chain, keys, delayId, "queue", { call }, 2),
    "signed by two of the three signers",
  );
  const waiting = await chain.view<{ runs_at: bigint } | null>(delayId, "get", { id });
  need(two.ok && waiting, `two signatures did not queue ${call.name}: ${two.hash}`);
  need(
    Number(waiting!.runs_at) - Date.parse(rec.transactions[name].closed_at) / 1000 === DELAY,
    `${call.name} may run after another delay`,
  );
  return Number(waiting!.runs_at);
};
/** Runs it at once, sent without simulation with the footprint of a read of the queued call, so the refusal TooEarly (contract #2) is on the ledger. */
const early = async (name: string, delayId: string, id: number) => {
  const sent = save(
    name,
    await chain.submit(await presign(chain, maker, delayId, "run", { id }, [{ fn: "get", args: { id } }])),
    "run at once, before the delay",
  );
  need(
    !sent.ok && rec.transactions[name].error === "contract #2",
    `the early run was not refused for being early: ${sent.hash}`,
  );
};
const wait = (until: number) => waitUntil(chain, until);
const lockState = async (pool: string, lock: string) => {
  const [pool_admin, installed, { min_collateral }] = await Promise.all([
    chain.view<string>(pool, "get_admin"),
    chain.view<boolean>(lock, "installed"),
    chain.view<{ min_collateral: bigint }>(pool, "get_config"),
  ]);
  return { pool_admin, installed, min_collateral: String(min_collateral) };
};

// 3. The install is the lock owner's call, so it is queued and waits the delay. One signature is not enough.
const install = { name: "install", args: [] as xdr.ScVal[] };
const one = save(
  "queue_install_1_of_3",
  await sendForMultisig(chain, keys, A.delayId, "queue", { call: install }, 1),
  "signed by one of the three signers",
);
need(!one.ok && (await chain.view(A.delayId, "get", { id: 0 })) == null, "one signature was enough");
const runsAt = await queue("queue_install_2_of_3", A.delayId, install, 0);
const runsAt2 = await queue("queue_install_2", B.delayId, install, 0);
await early("run_install_early", A.delayId, 0);
need((await chain.view(A.pool, "get_admin")) === poolAdmin.publicKey(), "the early run moved the admin role");

// 4. After the delay, anybody (here the maker) runs them: each lock takes its pool's admin role and closes the pool to loans that skip it.
await wait(Math.max(runsAt, runsAt2));
for (const [tag, { pool, lock, delayId }, key] of [
  ["", A, "freeze"],
  ["_2", B, "give_back"],
] as const) {
  const late = save(
    `run_install${tag}`,
    await chain.send(maker, await chain.callOp(delayId, "run", { id: 0 }), "run"),
    "run by an account that is not the admin, after the delay",
  );
  rec.installed[key] = await lockState(pool, lock);
  need(
    late.ok &&
      rec.installed[key].pool_admin === lock &&
      rec.installed[key].installed &&
      rec.installed[key].min_collateral === String(CLOSED),
    `the run after the delay did not install ${lock}: ${late.hash}, ${JSON.stringify(rec.installed[key])}`,
  );
}
saveRecord(rec, FILE);

// 5. freeze(2), at once: one signature is not enough, two are. Then a looser one, 0, is refused with NotStricter (contract #7), on the ledger.
const f1 = save(
  "freeze_2_1_of_3",
  await sendForMultisig(chain, keys, A.delayId, "freeze", { pool_status: 2 }, 1),
  "signed by one of the three signers",
);
rec.status.after_1_of_3 = await status(A.pool);
need(!f1.ok && rec.status.after_1_of_3 === 3, `one signature froze the pool: ${f1.hash}`);
const f2 = save(
  "freeze_2_2_of_3",
  await sendForMultisig(chain, keys, A.delayId, "freeze", { pool_status: 2 }, 2),
  "signed by two of the three signers",
);
rec.status.after_2_of_3 = await status(A.pool);
need(
  f2.ok && rec.status.after_2_of_3 === 2,
  `two signatures did not freeze the pool: ${f2.hash}, status ${rec.status.after_2_of_3}`,
);
// Simulated as freeze(4), which works, and sent as freeze(0), so the refusal is on the ledger and not only in a simulation.
const loose = save(
  "freeze_0_looser",
  await sendForMultisig(chain, keys, A.delayId, "freeze", { pool_status: 0 }, 2, { pool_status: 4 }),
  "freeze to 0 (active), signed by two: looser than 2",
);
rec.status.after_looser = await status(A.pool);
need(
  !loose.ok && rec.transactions.freeze_0_looser.error === "contract #7" && rec.status.after_looser === 2,
  `the looser freeze was not refused as NotStricter: ${loose.hash}`,
);
saveRecord(rec, FILE);

// 6. On the second pool: give_back to the multisig, queued, refused at once, run after the delay. The role is then on offer to the multisig, which takes it.
const to = admin.publicKey(),
  giveBack = { name: "give_back", args: [new Address(to).toScVal()] };
const backAt = await queue("queue_give_back", B.delayId, giveBack, 1);
await early("run_give_back_early", B.delayId, 1);
need((await lockState(B.pool, B.lock)).installed, "the early run took the lock out");
await wait(backAt);
// Sent without the multisig's signature, by an account that is not the admin: give_back offers the role, and only `to` can take it.
const back = save(
  "run_give_back",
  await chain.submit(await presign(chain, maker, B.delayId, "run", { id: 1 }, [{ fn: "run", args: { id: 1 } }])),
  "run by an account that is not the admin, after the delay",
);
const afterRun = await lockState(B.pool, B.lock);
need(
  back.ok && !afterRun.installed && afterRun.pool_admin === B.lock && afterRun.min_collateral === "10000000",
  `give_back did not run: ${back.hash}, ${JSON.stringify(afterRun)}`,
);
const accept = save(
  "accept_admin_multisig",
  await sendForMultisig(chain, keys, B.pool, "accept_admin", {}, 2),
  "the multisig takes the role it was offered, two of three signatures",
);
const after_accept = { pool_admin: await chain.view<string>(B.pool, "get_admin") };
rec.give_back = { to, after_run: afterRun, after_accept };
need(accept.ok && after_accept.pool_admin === to, `the pool's admin is ${after_accept.pool_admin}, not the multisig`);
saveRecord(rec, FILE);
console.log(
  `installs waited ${DELAY} s; freeze(2) needed two signatures and ran at once; the first pool's status is ${rec.status.after_looser}; freeze(0) was refused. The second pool's admin is the multisig again. ${FILE}`,
);
