// The lock's owner can be a contract that makes every change wait. This puts contracts/owner-delay on the test network as the owner of a
// fresh copy of lock v3, with a 2-of-3 multisig account as its admin, queues a set_rule (one signature, then two), runs it at once (it
// must fail), waits out the delay, runs it again (it must pass) and reads the rule back. Everything goes into deployments/testnet-owner-delay.json.
// freeze is not run here: it calls the pool's set_status through the lock, and this lock is no pool's admin. Its tests run on Blend's pool code.
//   node scripts/owner-delay.ts
// All keys are made here and forgotten at the end. The lock is not installed and is no pool's admin: it borrows the pool and the engine
// of deployments/testnet-lock-v3.json only because set_rule asks that engine for the asset's policy.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  Address,
  Chain,
  Keypair,
  Operation,
  PASSPHRASE,
  nativeToScVal,
  TESTNET_BID,
  TESTNET_HORIZON,
  TransactionBuilder,
  sha256,
  type Sent,
} from "../packages/sdk/src/index.ts";
import { createOp, upload } from "./door-lib.ts";
import {
  DEPLOYMENTS,
  ROOT,
  chainTime,
  deployedAt,
  keep,
  loadRecord,
  presign,
  saveRecord,
  sendForMultisig,
  saltFor,
  type ContractEntry,
  type Role,
  type TxEntry,
} from "./lib.ts";

const FILE = join(DEPLOYMENTS, "testnet-owner-delay.json");
const THRESHOLD = 2;
const DELAY = 300; // seconds; a test value that a CI job can wait out. A real pool would pick hours or days.
const wasm = (name: string) => readFileSync(join(ROOT, "deployments", "wasm", name));
const code = wasm("firebreak_door_v3.wasm"),
  delayCode = wasm("firebreak_owner_delay.wasm");
const v3 = loadRecord<{ contracts: Record<string, ContractEntry> }>(
  join(ROOT, "deployments", "testnet-lock-v3.json"),
)!.contracts;
if (sha256(code) !== v3.new_lock.wasm_sha256)
  throw new Error("deployments/wasm/firebreak_door_v3.wasm is not the code of lock v3");

const chain = new Chain(),
  maker = Keypair.random(),
  admin = Keypair.random(),
  signers = [1, 2, 3].map(() => Keypair.random());
await chain.assertTestnet();
for (const k of [maker, admin]) await chain.server.fundAddress(k.publicKey());

const rec = {
  network: "testnet",
  passphrase: PASSPHRASE,
  salt: randomBytes(16).toString("hex"),
  note: `The owner of a fresh copy of lock v3, not installed on any pool, is the owner-delay contract. Its admin, a 2-of-3 multisig account, can queue any owner call of the lock and cancel it; anybody can run it ${DELAY} s after it was queued, not before. A queued call waits until it is run or cancelled. Only freeze, a stricter pool status, runs at once; every other change, including any that lifts a freeze, waits the delay. ${DELAY} s is a test value; a real pool would pick hours or days. All keys were made in the run and never saved.`,
  delay_seconds: 0,
  accounts: { maker: maker.publicKey(), admin: admin.publicKey() },
  multisig: {} as { signers: string[]; master_weight: number; thresholds: { low: number; med: number; high: number } },
  contracts: { pool: v3.new_pool, engine: v3.engine, token_xlm: v3.token_xlm } as Record<string, ContractEntry>,
  rule: {} as { asset: string; cap: string; max_gap_bps: number },
  queued: {} as { id: number; queued_at: string; runs_at: string },
  transactions: {} as Record<string, TxEntry>,
};
const save = (name: string, sent: Sent, note?: string) => {
  rec.transactions[name] = keep(sent, note);
  saveRecord(rec, FILE);
  console.log(`  ${name.padEnd(16)} ${sent.ok ? "ok    " : "FAILED"} ${sent.hash}`);
  return sent;
};

// 1. The admin account becomes a 2-of-3 multisig, as in scripts/multisig-owner.ts.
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
if (
  !save(
    "set_options",
    await chain.submit(setup),
    "three signers of weight 1, the account's own key 0, all thresholds 2",
  ).ok
)
  throw new Error("the multisig was not set up");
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
if (
  rec.multisig.master_weight !== 0 ||
  signers.some((s) => weight(s.publicKey()) !== 1) ||
  rec.multisig.thresholds.med !== THRESHOLD
)
  throw new Error(`the account is not 2 of 3: ${JSON.stringify(seen.signers)}`);
saveRecord(rec, FILE);

// 2. The delay contract's code, then a fresh lock v3 owned by the delay contract's address, then the delay contract itself at that address.
const salt = (what: string) => saltFor(rec.salt, what);
const idOf = (s: Buffer) => deployedAt(maker.publicKey(), s);
const delayId = idOf(salt("delay"));
save(
  "upload_delay",
  await upload(chain, maker, "owner delay", delayCode),
  "contracts/owner-delay, built with stellar-cli 30",
);
const made = save(
  "deploy_lock",
  await chain.send(
    maker,
    createOp(maker.publicKey(), code, salt("lock"), { owner: delayId, pool: v3.new_pool.id, engine: v3.engine.id }),
    "deploy lock",
  ),
);
const lock = String(made.value);
rec.contracts.lock = {
  id: lock,
  wasm_sha256: await chain.wasmHash(lock),
  tx: made.hash,
  note: "Lock v3, unchanged, owned by the delay contract. A fresh copy, not installed on any pool. Unaudited, on testnet only.",
};
if (rec.contracts.lock.wasm_sha256 !== v3.new_lock.wasm_sha256) throw new Error(`${lock} runs other code`);
const delayMade = save(
  "deploy_delay",
  await chain.send(
    maker,
    createOp(maker.publicKey(), delayCode, salt("delay"), { admin: admin.publicKey(), lock, delay: BigInt(DELAY) }),
    "deploy delay",
  ),
);
if (String(delayMade.value) !== delayId) throw new Error(`the delay contract is at ${delayMade.value}, not ${delayId}`);
rec.contracts.owner_delay = {
  id: delayId,
  wasm_sha256: await chain.wasmHash(delayId),
  tx: delayMade.hash,
  note: "contracts/owner-delay: the lock's owner. Unaudited, on testnet only.",
};
if (rec.contracts.owner_delay.wasm_sha256 !== sha256(delayCode)) throw new Error(`${delayId} runs other code`);
if ((await chain.view(lock, "owner")) !== delayId) throw new Error("the lock has another owner");
saveRecord(rec, FILE);

// 3. The admin queues a set_rule: one signature is not enough, two are.
const args = { asset: v3.token_xlm.id, cap: 1_000n * 10_000_000n, max_gap_bps: 100 };
rec.rule = { asset: args.asset, cap: String(args.cap), max_gap_bps: args.max_gap_bps };
const call = {
  call: {
    name: "set_rule",
    args: [
      new Address(args.asset).toScVal(),
      nativeToScVal(args.cap, { type: "i128" }),
      nativeToScVal(args.max_gap_bps, { type: "u32" }),
    ],
  },
};
const keys = { anyone: maker, signer1: signers[0], signer2: signers[1], signer3: signers[2] } as Record<Role, Keypair>;
const one = save(
  "queue_1_of_3",
  await sendForMultisig(chain, keys, delayId, "queue", call, 1),
  "signed by one of the three signers",
);
if (one.ok || (await chain.view(delayId, "get", { id: 0 })) != null) throw new Error("one signature was enough");
const two = save(
  "queue_2_of_3",
  await sendForMultisig(chain, keys, delayId, "queue", call, 2),
  "signed by two of the three signers",
);
const id = 0;
const waiting = await chain.view<{ runs_at: bigint } | null>(delayId, "get", { id });
if (!two.ok || !waiting) throw new Error(`two signatures did not queue the call: ${two.hash}`);
const queuedAt = Date.parse(rec.transactions.queue_2_of_3.closed_at) / 1000;
rec.delay_seconds = Number(waiting.runs_at) - queuedAt;
if (rec.delay_seconds !== DELAY)
  throw new Error(`the call may run ${rec.delay_seconds} s after it was queued, not ${DELAY}`);
rec.queued = {
  id,
  queued_at: rec.transactions.queue_2_of_3.closed_at,
  runs_at: new Date(Number(waiting.runs_at) * 1000).toISOString(),
};
saveRecord(rec, FILE);

// 4. Run at once: refused with TooEarly (contract #2). Sent without simulation, with the footprint of a read of the queued call, so the refusal is on the ledger.
const early = save(
  "run_early",
  await chain.submit(await presign(chain, maker, delayId, "run", { id }, [{ fn: "get", args: { id } }])),
  "run at once, before the delay",
);
if (
  early.ok ||
  rec.transactions.run_early.error !== "contract #2" ||
  (await chain.view(lock, "rule", { asset: args.asset })) != null
)
  throw new Error(`the early run was not refused for being early: ${early.hash}`);

// 5. Wait out the delay on the network's own clock, then anybody (here the maker) runs it.
for (let now = await chainTime(chain); now < Number(waiting.runs_at); now = await chainTime(chain)) {
  console.log(`  waiting ${Number(waiting.runs_at) - now} s`);
  await new Promise((r) => setTimeout(r, 15_000));
}
const late = save(
  "run_after_delay",
  await chain.send(maker, await chain.callOp(delayId, "run", { id }), "run"),
  "run by an account that is not the admin, after the delay",
);
const rule = await chain.view<{ cap: bigint; max_gap_bps: number } | null>(lock, "rule", { asset: args.asset });
if (!late.ok || rule?.cap !== args.cap || rule.max_gap_bps !== args.max_gap_bps)
  throw new Error(`the run after the delay did not set the rule: ${late.hash}`);
if ((await chain.view<{ runs_at: bigint } | null>(delayId, "get", { id })) != null)
  throw new Error("the call is still queued");
console.log(`delay ${rec.delay_seconds} s: early run refused, run after the delay set the rule. ${FILE}`);
