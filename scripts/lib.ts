// Shared by the testnet scripts: record files, saved evidence, throwaway keys, contract addresses and salts, multisig signing, explorer links.
import { updateJson } from "./update-json.ts";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Address,
  Chain,
  Keypair,
  Operation,
  PASSPHRASE,
  SorobanDataBuilder,
  TESTNET_BID,
  TransactionBuilder,
  authorizeEntry,
  busy,
  nativeToScVal,
  onChainError,
  rpc,
  scValToNative,
  stellarAsset,
  xdr,
  type Args,
  type Sent,
} from "../packages/sdk/src/index.ts";
import { saveEvidence } from "./evidence.ts";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// FIREBREAK_DEPLOYMENTS and FIREBREAK_KEYS let a trial run use other folders, so it can't overwrite the real records or keys.
export const DEPLOYMENTS = process.env.FIREBREAK_DEPLOYMENTS
  ? resolve(process.env.FIREBREAK_DEPLOYMENTS)
  : join(ROOT, "deployments");
export const RECORD = join(DEPLOYMENTS, "testnet.json");
export const EVIDENCE = join(DEPLOYMENTS, "evidence");
/** stellar.expert's pages for a testnet transaction and a testnet contract. */
export const txLink = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const contractLink = (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`;
const KEYS = process.env.FIREBREAK_KEYS ?? join(homedir(), ".config", "firebreak", "testnet-keys.json");

export interface ContractEntry {
  id: string;
  wasm_sha256: string | null;
  tx: string | null;
  note?: string;
}
export interface TxEntry {
  hash: string;
  ledger: number;
  closed_at: string;
  ok: boolean;
  error?: string;
  note?: string;
  /** The function it called and the contract, or the kind of operation. */
  call?: string;
  on?: string;
}
/** deployments/testnet.json: the accounts, contracts and transactions of our test-network deployment. */
export interface DeployRecord {
  network: "testnet";
  passphrase: string;
  salt: string;
  accounts: Record<string, string>;
  contracts: Record<string, ContractEntry>;
  transactions: Record<string, TxEntry>;
  sandbox?: Sandbox;
  status_admin?: StatusAdmin;
  twins?: Twins;
  scenario?: { started_at: string; finished_at?: string; steps: ScenarioStep[]; setup: TxEntry[]; bot?: BotSample[] };
}
export interface Sandbox {
  contracts: Record<string, ContractEntry>;
  /** Amounts in stroops for the dashboard's walkthrough. */
  attack: { collateral: string; borrow: string; small_borrow: string };
  policy: Record<string, unknown>;
  walkthrough?: ScenarioStep[];
}
/** A pool controlled like Fixed v2.1 on mainnet: its admin is a pool-status-admin contract that a 4-of-7 multisig owns. */
export interface StatusAdmin {
  copies: typeof FIXED_V2;
  contracts: Record<string, ContractEntry>;
  multisig: { account: string; signers: string[]; threshold: number };
  policy: Record<string, unknown>;
  /** Transactions the multisig signed, by part of the story. Each needed four signatures. */
  multisig_transactions?: Record<string, number>;
  /** What was read before the multisig gave anything away, and again right before the real offer. */
  checks?: { when: string; ledger: number; read: string; value: string; ok: boolean }[];
  /** What the network says to a multisig transaction with three signatures. It never reaches a ledger, so there is no hash to look up. */
  three_signature_envelope?: string;
  steps?: ScenarioStep[];
  setup?: TxEntry[];
}
/** Two pools that differ in one thing: one has Firebreak. Both read the same feed. */
export interface Twins {
  contracts: Record<string, ContractEntry>;
  policy: Record<string, unknown>;
  /** What was made smaller or simpler than in February. */
  scale: string;
  loans: { symbol: string; token: string; amount: string; usd: number; february_amount: string; february_tx: string }[];
  collateral: string;
  steps?: TwinStep[];
  setup?: TxEntry[];
  summary?: Record<TwinPool, { lent_usd: number; refused_usd: number; lent: string[]; refused: string[] }>;
  race?: { rules: string; rounds: RaceRound[]; firebreak_won: number; attacker_won: number; lent_usd: number };
}
export type TwinPool = "control" | "protected";
export interface TwinStep extends ScenarioStep {
  part: "attack" | "honest";
  pool: TwinPool | "both";
  loan?: number;
}
export interface RaceRound {
  price: TxEntry;
  borrow: TxEntry;
  trigger: TxEntry;
  winner: "firebreak" | "attacker";
  lent_usd: number;
  /** From the close of the ledger with the bad price. */
  borrow_seconds: number;
  trigger_seconds: number;
  /** Place in the ledger. When both landed in the same one, the lower number went first. */
  borrow_order: number;
  trigger_order: number;
}
/** One run of the real bot: it was only polling, and did not know when the price would come. */
export interface BotSample {
  price: TxEntry;
  trigger: TxEntry;
  response_seconds: number;
  bot_reported_seconds: number | null;
}
export interface ScenarioStep {
  step: string;
  expected: string;
  observed: string;
  pool_status: string;
  tx: TxEntry;
}

export const ROLES = ["deployer", "dao", "supplier", "borrower", "anyone", "bot", "visitor", "multisig"] as const;
/** The multisig's seven signers. They only sign, never send, so they need no funded account. */
export const SIGNERS = ["signer1", "signer2", "signer3", "signer4", "signer5", "signer6", "signer7"] as const;
export const THRESHOLD = 4;
export type Role = (typeof ROLES)[number] | (typeof SIGNERS)[number];

/** Blend's Fixed v2.1 on mainnet, the pool that `status_admin` in the record copies. Only read. */
export const FIXED_V2 = {
  pool: "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO",
  status_admin: "CDGQFAOSQXRZEEVAXL4CIWNJZJINYOHYRGFRUCWSNIMW2LBOVLUC3CPK",
  owner: "GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4",
};
export const STATUS_ADMIN_SHA256 = "3dcd913e4583eb1bf5cf5dc0de197c5a77d944057cc7b4d7faf0379c2cb1b348";

type Transaction = Awaited<ReturnType<Chain["prepare"]>>;

/** The rule tested in eval/, read from its file so the two can't drift apart. */
const tested = JSON.parse(readFileSync(join(ROOT, "eval", "thresholds.json"), "utf8")).policy;
export const policyFor = (
  feed: string,
  asset: string,
  min_hold_ledgers: number = tested.min_hold_ledgers,
  level: 2 | 4 = 2,
) => ({
  feed,
  feed_asset: stellarAsset(asset),
  records: tested.records,
  min_history: tested.min_history,
  max_dev_bps: tested.max_dev_bps,
  max_age: BigInt(tested.max_age),
  refs: [],
  ref_max_dev_bps: tested.ref_max_dev_bps,
  require_ref: tested.require_ref,
  level,
  min_hold_ledgers,
  normal_rounds: tested.normal_rounds,
  band_bps: tested.band_bps,
});

export function loadRecord<T = DeployRecord>(file = RECORD): T | null {
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}
export function saveRecord(r: object, file = RECORD): void {
  mkdirSync(DEPLOYMENTS, { recursive: true });
  writeFileSync(file + ".tmp", JSON.stringify(r, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n");
  renameSync(file + ".tmp", file);
}

/** What a transaction called, read from its signed envelope. */
export function callOf(envelopeXdr: string): { call: string; on?: string; args?: unknown[] } {
  const op = (TransactionBuilder.fromXDR(envelopeXdr, PASSPHRASE) as Transaction).operations[0];
  if (op.type !== "invokeHostFunction") return { call: op.type };
  if (op.func.type !== "hostFunctionTypeInvokeContract") return { call: op.func.type.replace("hostFunctionType", "") };
  const { contractAddress, functionName, args } = op.func.invokeContract;
  return {
    call: functionName.toString(),
    on: Address.fromScAddress(contractAddress).toString(),
    args: args.map((a) => scValToNative(a)),
  };
}

/** The address of the contract that a creation with this preimage makes on the test network. */
export function contractId(contractIdPreimage: xdr.ContractIdPreimage, passphrase: string = PASSPHRASE): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: createHash("sha256").update(passphrase).digest(),
      contractIdPreimage,
    }),
  );
  return Address.contract(createHash("sha256").update(preimage.toXDR()).digest()).toString();
}
/** The address that `deployer` gets for a contract it creates with `salt`, known before the contract is made. */
export const deployedAt = (deployer: string, salt: Buffer) =>
  contractId(
    xdr.ContractIdPreimage.contractIdPreimageFromAddress(
      new xdr.ContractIdPreimageFromAddress({ address: new Address(deployer).toScAddress(), salt }),
    ),
  );

/** The salt of the contract called `what` in a run whose record keeps `runSalt`: the same name gives the same address. */
export const saltFor = (runSalt: string, what: string) => createHash("sha256").update(`${runSalt}/${what}`).digest();

/** What a creation transaction made: the contract, the code it started with and its constructor arguments. Null for any other transaction. */
export function creationOf(envelopeXdr: string): { id: string; wasm: string; args: unknown[] } | null {
  const op = (TransactionBuilder.fromXDR(envelopeXdr, PASSPHRASE) as Transaction).operations[0];
  if (op.type !== "invokeHostFunction" || op.func.type !== "hostFunctionTypeCreateContractV2") return null;
  const { contractIdPreimage, executable, constructorArgs } = op.func.createContractV2;
  if (executable.type !== "contractExecutableWasm") return null;
  return {
    id: contractId(contractIdPreimage),
    wasm: Buffer.from(executable.wasmHash.value).toString("hex"),
    args: constructorArgs.map((a) => scValToNative(a)),
  };
}

/** Saves what the RPC returned for a transaction, so the evidence outlives a testnet reset. */
export function keep(sent: Sent, note?: string): TxEntry {
  const { status, ledger, createdAt, envelopeXdr, resultXdr, resultMetaXdr, diagnosticEventsXdr = [] } = sent.raw;
  const error = sent.ok ? null : onChainError(diagnosticEventsXdr);
  const { call, on } = callOf(envelopeXdr);
  saveEvidence(EVIDENCE, {
    hash: sent.hash,
    status,
    ledger,
    createdAt,
    envelopeXdr,
    resultXdr,
    resultMetaXdr,
    diagnosticEventsXdr,
  });
  return {
    hash: sent.hash,
    ledger,
    closed_at: new Date(Number(createdAt) * 1000).toISOString(),
    ok: sent.ok,
    call,
    ...(on && { on }),
    ...(error && { error }),
    ...(note && { note }),
  };
}

export function loadKeys(): Record<Role, Keypair> {
  const all = [...ROLES, ...SIGNERS];
  const saved = updateJson<Partial<Record<Role, string>>>(KEYS, (data) => {
    const missing = all.filter((r) => !data[r]);
    for (const r of missing) data[r] = Keypair.random().secret();
    return missing.length > 0;
  });
  return Object.fromEntries(all.map((r) => [r, Keypair.fromSecret(saved[r]!)])) as Record<Role, Keypair>;
}

export async function fund(chain: Chain, address: string): Promise<void> {
  // Not from Horizon: its page for accounts answered 500 for a while on 28 December 2026, and nothing else here needs it.
  const there = await busy(() =>
    chain.server.getAccount(address).then(
      () => true,
      (e) => {
        if (/not found/i.test(e?.message)) return false;
        throw e;
      },
    ),
  );
  if (!there) await chain.server.fundAddress(address);
}

/** Newest ledger's close time, in seconds: what contracts see as "now". */
export async function chainTime(chain: Chain): Promise<number> {
  const r = await busy(() => chain.server.getLatestLedger());
  return Number(r.closeTime);
}
/** Waits until the ledger time is `until` or later, saying every 15 s how long is left. */
export async function waitUntil(chain: Chain, until: number): Promise<void> {
  for (let now = await chainTime(chain); now < until; now = await chainTime(chain)) {
    console.log(`  waiting ${until - now} s`);
    await new Promise((r) => setTimeout(r, 15_000));
  }
}

/** A call by the multisig, signed by its first `count` signers. */
export async function multisigTx(
  chain: Chain,
  keys: Record<Role, Keypair>,
  id: string,
  fn: string,
  args: Args,
  count = THRESHOLD,
) {
  const tx = await chain.build(keys.multisig.publicKey(), await chain.callOp(id, fn, args));
  const ready = rpc.assembleTransaction(tx, await chain.simulate(tx, fn)).build();
  for (const s of SIGNERS.slice(0, count)) ready.sign(keys[s]);
  return ready;
}
export async function multisigSend(
  chain: Chain,
  keys: Record<Role, Keypair>,
  id: string,
  fn: string,
  args: Args,
): Promise<Sent> {
  return chain.deliver(() => multisigTx(chain, keys, id, fn, args), fn);
}

/** A call by the multisig that an outsider sends, with `count` of the signatures inside it. Too few make it fail on the ledger.
 *  `like`: the arguments of a call that works, simulated instead of `args`, so that a call the contract refuses still gets onto the ledger.
 *  `as`: the account that signs, if not the one the contract asks for, such as an admin it no longer has. */
export async function sendForMultisig(
  chain: Chain,
  keys: Record<Role, Keypair>,
  contractId: string,
  fn: string,
  args: Args,
  count: number,
  like?: Args,
  as?: string,
): Promise<Sent> {
  const bare = await chain.build(keys.anyone.publicKey(), await chain.callOp(contractId, fn, like ?? args));
  const sim = await chain.simulate(bare, fn);
  let [entry] = sim.result!.auth;
  if (as) {
    const c = entry.credentials as unknown as {
      type: "sorobanCredentialsAddress" | "sorobanCredentialsAddressV2";
      value: xdr.SorobanAddressCredentials;
    };
    entry = new xdr.SorobanAuthorizationEntry({
      rootInvocation: entry.rootInvocation,
      credentials: xdr.SorobanCredentials[c.type](
        new xdr.SorobanAddressCredentials({
          address: new Address(as).toScAddress(),
          nonce: c.value.nonce,
          signatureExpirationLedger: 0,
          signature: xdr.ScVal.scvVoid(),
        }),
      ),
    });
  }
  if (like) {
    const { credentials, rootInvocation: root } = entry,
      { contractFn } = root.function as unknown as { contractFn: xdr.InvokeContractArgs };
    const call = new xdr.InvokeContractArgs({
      contractAddress: contractFn.contractAddress,
      functionName: fn,
      args: (await chain.spec(contractId)).funcArgsToScVals(fn, args),
    });
    entry = new xdr.SorobanAuthorizationEntry({
      credentials,
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call),
        subInvocations: root.subInvocations,
      }),
    });
  }
  const until = (await chain.server.getLatestLedger()).sequence + 100;
  const signed = await authorizeEntry(
    entry,
    async (_, payload) => {
      // The network requires the signatures sorted by public key.
      const sigs = SIGNERS.slice(0, count).map((s) => ({
        public_key: keys[s].rawPublicKey(),
        signature: keys[s].sign(payload),
      }));
      sigs.sort((a, b) => Buffer.compare(a.public_key, b.public_key));
      const type = { public_key: ["symbol", null], signature: ["symbol", null] };
      return { signatureScVal: nativeToScVal(sigs, { type: sigs.map(() => type) as never }) };
    },
    until,
    PASSPHRASE,
  );
  // The simulation skips the signature checks, so it under-counts the cost: add a margin for them.
  const data = new SorobanDataBuilder(sim.transactionData.build());
  const r = sim.transactionData.build().resources;
  data
    .setResources(Number(r.instructions) + 5_000_000, Number(r.diskReadBytes) + 5_000, Number(r.writeBytes) + 1_000)
    .setResourceFee(String(Number(sim.minResourceFee) + 1_000_000));
  const op = Operation.invokeContractFunction({
    contract: contractId,
    function: fn,
    args: (await chain.spec(contractId)).funcArgsToScVals(fn, args),
    auth: [signed],
  });
  const tx = TransactionBuilder.cloneFrom(await chain.build(keys.anyone.publicKey(), op), {
    fee: String(Number(sim.minResourceFee) + 1_000_000 + TESTNET_BID),
    sorobanData: data.build(),
  }).build();
  tx.sign(keys.anyone);
  return chain.submit(tx);
}

export interface Allowance {
  data: xdr.SorobanTransactionData;
  resourceFee: number;
}
/** What calls that work read, write and cost, with room to spare, for a call that would fail in simulation. */
export async function allowanceLike(
  chain: Chain,
  who: string,
  contractId: string,
  like: { id?: string; fn: string; args: Args }[],
): Promise<Allowance> {
  const [ro, rw] = [new Map<string, xdr.LedgerKey>(), new Map<string, xdr.LedgerKey>()];
  let [instructions, read, write, fee] = [0, 0, 0, 0];
  for (const l of like) {
    const sim = await chain.simulate(
      await chain.build(who, await chain.callOp(l.id ?? contractId, l.fn, l.args), "0"),
      l.fn,
    );
    const { resources: r } = sim.transactionData.build();
    for (const k of sim.transactionData.getReadOnly()) ro.set(k.toXDR("base64"), k);
    for (const k of sim.transactionData.getReadWrite()) rw.set(k.toXDR("base64"), k);
    [instructions, read, write, fee] = [
      Math.max(instructions, Number(r.instructions)),
      Math.max(read, Number(r.diskReadBytes)),
      Math.max(write, Number(r.writeBytes)),
      Math.max(fee, Number(sim.minResourceFee)),
    ];
  }
  for (const k of rw.keys()) ro.delete(k);
  const resourceFee = fee * 2 + 1_000_000;
  const data = new SorobanDataBuilder()
    .setFootprint([...ro.values()], [...rw.values()])
    .setResources(Math.ceil(instructions * 1.5) + 5_000_000, read + 20_000, write + 5_000)
    .setResourceFee(String(resourceFee))
    .build();
  return { data, resourceFee };
}
/**
 * Signs a call without simulating it. `sequence` is the number before the one it uses. `signs`: the contract asks for the sender's own signature.
 * `inner`: a contract that it hands the same arguments on to, and that asks for the signature as well.
 */
export async function signWith(
  chain: Chain,
  who: Keypair,
  contractId: string,
  fn: string,
  args: Args,
  { data, resourceFee }: Allowance,
  sequence?: string,
  extraFee = 0,
  signs = fn === "submit",
  inner?: string,
) {
  // The signed authorization names the exact arguments, so nobody can reuse it for a different call.
  const scArgs = (await chain.spec(contractId)).funcArgsToScVals(fn, args);
  const agreed = (id: string, inside: xdr.SorobanAuthorizedInvocation[]) =>
    new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({ contractAddress: new Address(id).toScAddress(), functionName: fn, args: scArgs }),
      ),
      subInvocations: inside,
    });
  const auth = signs
    ? [
        new xdr.SorobanAuthorizationEntry({
          credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
          rootInvocation: agreed(contractId, inner ? [agreed(inner, [])] : []),
        }),
      ]
    : [];
  const op = Operation.invokeContractFunction({ contract: contractId, function: fn, args: scArgs, auth });
  const tx = TransactionBuilder.cloneFrom(await chain.build(who.publicKey(), op, sequence), {
    fee: String(resourceFee + TESTNET_BID + extraFee),
    sorobanData: data,
  }).build();
  tx.sign(who);
  return tx;
}
/** Signs a call with a footprint borrowed from calls that work, so that a refusal still gets onto the ledger. */
export const presign = async (
  chain: Chain,
  who: Keypair,
  contractId: string,
  fn: string,
  args: Args,
  like: { id?: string; fn: string; args: Args }[],
  sequence?: string,
  signs = fn === "submit",
) =>
  signWith(
    chain,
    who,
    contractId,
    fn,
    args,
    await allowanceLike(chain, who.publicKey(), contractId, like),
    sequence,
    0,
    signs,
  );
/** install-lock.ts: an install whose owner is one bare key is refused, unless --no-owner-protection-test-only asks for it. Returns a warning to print, if any. */
export const ownerProtection = ({
  delay,
  testOnly,
  dryRun,
}: {
  delay?: number;
  testOnly?: boolean;
  dryRun?: boolean;
}): string | undefined => {
  if (delay && testOnly)
    throw new Error("--owner-delay and --no-owner-protection-test-only: give one of them, not both");
  if (delay) return undefined;
  if (testOnly)
    return "!!! WARNING: --no-owner-protection-test-only. The lock's owner is one key with no delay: whoever holds it can change every rule at once. For the test network only, never for a pool with real money. !!!";
  if (dryRun)
    return "!!! WARNING: no --owner-delay. Dry run only: a real run is refused unless you give --owner-delay <seconds> (with --delay-admin <G...> for a multisig), or --no-owner-protection-test-only on the test network. !!!";
  throw new Error(
    "refused: the lock's owner would be one key with no delay. Give --owner-delay <seconds> (and --delay-admin <G...> for a multisig account), or --no-owner-protection-test-only for a test pool",
  );
};
