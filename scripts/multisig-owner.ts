// The lock's owner is only an address, so it can be a classic account with several signers. This makes one, 2 of 3, on the test network,
// creates a fresh lock v3 from the code already there with that account as its owner, and sends the same set_rule twice:
// with one signature it must fail, with two it must pass. Everything goes into deployments/testnet-multisig-owner.json.
//   node scripts/multisig-owner.ts
// All keys are made here and forgotten at the end. The lock is not installed and is no pool's admin: it borrows the pool and the engine
// of deployments/testnet-lock-v3.json only because set_rule asks that engine for the asset's policy.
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
  sha256,
  xdr,
  type Sent,
} from "../packages/sdk/src/index.ts";
import { createOp } from "./door-lib.ts";
import {
  DEPLOYMENTS,
  ROOT,
  keep,
  loadRecord,
  saveRecord,
  sendForMultisig,
  saltFor,
  type ContractEntry,
  type Role,
  type TxEntry,
} from "./lib.ts";

const FILE = join(DEPLOYMENTS, "testnet-multisig-owner.json");
const THRESHOLD = 2;
const code = readFileSync(join(ROOT, "deployments", "wasm", "firebreak_door_v3.wasm"));
const v3 = loadRecord<{ contracts: Record<string, ContractEntry> }>(
  join(ROOT, "deployments", "testnet-lock-v3.json"),
)!.contracts;
if (sha256(code) !== v3.new_lock.wasm_sha256)
  throw new Error("deployments/wasm/firebreak_door_v3.wasm is not the code of lock v3");

const chain = new Chain(),
  maker = Keypair.random(),
  owner = Keypair.random(),
  signers = [1, 2, 3].map(() => Keypair.random());
await chain.assertTestnet();
for (const k of [maker, owner]) await chain.server.fundAddress(k.publicKey());

const rec = {
  network: "testnet",
  passphrase: PASSPHRASE,
  salt: randomBytes(16).toString("hex"),
  note: "The owner of a fresh lock v3 is a classic account whose own key has weight 0 and whose three signers have weight 1 each, all thresholds 2. A contract asks such an account for its medium threshold. The lock is not installed and is no pool's admin; it reads the engine's policy for the pool of lock v3. All keys were made in the run and never saved.",
  accounts: { maker: maker.publicKey(), owner: owner.publicKey() },
  multisig: {} as { signers: string[]; master_weight: number; thresholds: { low: number; med: number; high: number } },
  contracts: { pool: v3.new_pool, engine: v3.engine, token_xlm: v3.token_xlm } as Record<string, ContractEntry>,
  rule: {} as { asset: string; cap: string; max_gap_bps: number },
  /** The network's own words for the failure with one signature, from its diagnostic events. */
  one_signature: {} as { said: string; weight: number; threshold: number },
  transactions: {} as Record<string, TxEntry>,
};
const save = (name: string, sent: Sent, note?: string) => {
  rec.transactions[name] = keep(sent, note);
  saveRecord(rec, FILE);
  console.log(`  ${name.padEnd(16)} ${sent.ok ? "ok    " : "FAILED"} ${sent.hash}`);
  return sent;
};

// 1. The owner account becomes a 2-of-3 multisig, signed by its own key, which this same transaction switches off.
const account = await chain.server.getAccount(owner.publicKey());
const builder = new TransactionBuilder(account, { fee: String(TESTNET_BID), networkPassphrase: PASSPHRASE }).setTimeout(
  300,
);
for (const s of signers)
  builder.addOperation(Operation.setOptions({ signer: { ed25519PublicKey: s.publicKey(), weight: 1 } }));
builder.addOperation(
  Operation.setOptions({ masterWeight: 0, lowThreshold: THRESHOLD, medThreshold: THRESHOLD, highThreshold: THRESHOLD }),
);
const setup = builder.build();
setup.sign(owner);
if (
  !save(
    "set_options",
    await chain.submit(setup),
    "three signers of weight 1, the account's own key 0, all thresholds 2",
  ).ok
)
  throw new Error("the multisig was not set up");

// What the network now says about the account, not what was asked for.
const seen = await (await fetch(`${TESTNET_HORIZON}/accounts/${owner.publicKey()}`)).json();
const weight = (key: string) => seen.signers.find((s: { key: string }) => s.key === key)?.weight;
rec.multisig = {
  signers: signers.map((s) => s.publicKey()),
  master_weight: weight(owner.publicKey()),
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

// 2. A fresh lock from lock v3's code, already on the network: created by its hash, not uploaded.
const salt = saltFor(rec.salt, "lock");
const made = save(
  "deploy_lock",
  await chain.send(
    maker,
    createOp(maker.publicKey(), code, salt, { owner: owner.publicKey(), pool: v3.new_pool.id, engine: v3.engine.id }),
    "deploy lock",
  ),
);
const lock = String(made.value);
rec.contracts.lock = {
  id: lock,
  wasm_sha256: await chain.wasmHash(lock),
  tx: made.hash,
  note: "Lock v3, unchanged, owned by the 2-of-3 account. Not installed. Unaudited, on testnet only.",
};
if (rec.contracts.lock.wasm_sha256 !== v3.new_lock.wasm_sha256) throw new Error(`${lock} runs other code`);
if ((await chain.view(lock, "owner")) !== owner.publicKey()) throw new Error("the lock has another owner");
saveRecord(rec, FILE);

// 3. The same set_rule, sent by the maker for the owner, with one signature and then with two.
const args = { asset: v3.token_xlm.id, cap: 1_000n * 10_000_000n, max_gap_bps: 100 };
rec.rule = { asset: args.asset, cap: String(args.cap), max_gap_bps: args.max_gap_bps };
const keys = { anyone: maker, signer1: signers[0], signer2: signers[1], signer3: signers[2] } as Record<Role, Keypair>;
const one = save(
  "set_rule_1_of_3",
  await sendForMultisig(chain, keys, lock, "set_rule", args, 1),
  "signed by one of the three signers",
);
if (one.ok || (await chain.view(lock, "rule", { asset: args.asset })) != null)
  throw new Error("one signature was enough");
type Data = { vec?: { string?: string; u32?: number }[] };
const data = (one.raw.diagnosticEventsXdr ?? []).map(
  (d) =>
    (xdr.DiagnosticEvent.fromXDR(d, "base64").toJson() as { event: { body: { v0?: { data: Data } } } }).event.body.v0
      ?.data.vec,
);
const found = data.find((v) => /threshold/.test(String(v?.[0]?.string))),
  said = found && ([found[0].string!, found[1].u32!, found[2].u32!] as const);
if (!said || said[1] !== 1 || said[2] !== THRESHOLD)
  throw new Error(`one signature failed for another reason: ${one.hash}`);
rec.one_signature = { said: said[0], weight: said[1], threshold: said[2] };
saveRecord(rec, FILE);
const two = save(
  "set_rule_2_of_3",
  await sendForMultisig(chain, keys, lock, "set_rule", args, 2),
  "signed by two of the three signers",
);
const rule = await chain.view<{ cap: bigint } | null>(lock, "rule", { asset: args.asset });
if (!two.ok || rule?.cap !== args.cap) throw new Error(`two signatures did not set the rule: ${two.hash}`);
console.log(`one signature: ${said[0]} (${said[1]} < ${said[2]}); two signatures: the rule is set. ${FILE}`);
