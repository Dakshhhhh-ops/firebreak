// Testnet access. Contract IDs always come from deployments/testnet.json.
import { POLICY_ERROR } from "../../../sdk/src/firebreak";
import { Account, Address, Asset, Contract, Keypair, Memo, nativeToScVal, Networks, Operation, rpc, scValToNative, SorobanDataBuilder, type Transaction, TransactionBuilder, xdr } from "@stellar/stellar-sdk";

const RPC = import.meta.env.VITE_TESTNET_RPC ?? "https://soroban-testnet.stellar.org";
/** Stroops offered to get into the next ledger: 0.1 test XLM, as in packages/sdk. A bid of 0.001 was never included on 24 Dec 2026. */
const FEE = "1000000";
/** Without a time limit, a node that never answers would leave the page waiting for ever. */
export const server = new rpc.Server(RPC, { timeout: 20_000 });

export const addr = (id: string) => new Address(id).toScVal();
export const u32 = (n: number) => xdr.ScVal.scvU32(n);

/** Firebreak's own error codes, from contracts/firebreak-policy/src/types.rs. */
/** Plain-English answers for the engine's errors (names in packages/sdk) and two of Blend's. */
const MESSAGES: Record<number, string> = {
  1: "The DAO has not written a policy for this asset.",
  2: "The policy is not valid.",
  3: "The evidence for an emergency isn't there.",
  4: "An incident is already open and the pool is already as strict as the policy asks.",
  5: "There is no open incident to close.",
  6: "The minimum waiting time after the freeze has not passed.",
  7: "The price has not been back to normal for long enough.",
  8: "The emergency stop or the pool refused the change.",
  9: "The emergency stop is not set up for this pool.",
  10: "This pool already has the most policies allowed.",
  11: "The pool's owners have already stopped it, so there is nothing to do.",
  12: "The contract can't judge the price right now. A feed or a second price didn't answer, is too old, or shows too little.",
  13: "Only the pool's owners can close this incident: the second price disagreed with the feed when it opened.",
  14: "Another asset of this pool still looks abnormal or can't be judged, so the pool stays stopped.",
  1205: "Blend refused the loan: the collateral is worth too little.",
  1206: "Blend refused the loan: new borrowing is stopped.",
};
const BLEND_ERROR: Record<number, string> = { 1205: "InvalidHf", 1206: "InvalidPoolStatus" };
export class Refused extends Error {
  constructor(readonly code: number) {
    super(MESSAGES[code] ?? `The contract returned error ${code}.`);
  }
  get label() {
    const name = BLEND_ERROR[this.code] ?? Object.entries(POLICY_ERROR).find(([, c]) => c === this.code)?.[0];
    return `${name ?? "Contract error"} (error ${this.code})`;
  }
}
export function explain(detail: string): Error {
  const m = detail.match(/Error\(Contract, #(\d+)\)/);
  return m ? new Refused(Number(m[1])) : new Error(detail.split("\n")[0].slice(0, 200));
}

/** A fifth more resource fee than the dry run asked for: rent can grow before the call is applied. What isn't used comes back. */
export function withHeadroom(sim: Sim): Sim {
  const fee = (BigInt(sim.minResourceFee) * 6n) / 5n;
  return { ...sim, minResourceFee: String(fee), transactionData: new SorobanDataBuilder(sim.transactionData.build().toXDR()).setResourceFee(fee) };
}

function build(source: Account, contract: string, fn: string, args: xdr.ScVal[]) {
  return new TransactionBuilder(source, { fee: FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(contract).call(fn, ...args)).setTimeout(120).build();
}

/** The newest ledger with a transaction of this page, and the last sequence number each address used up. A node that is behind would answer from before it. */
let seen = 0;
const used = new Map<string, string>();
/** Tells later calls about a transaction that didn't go through `submit`. */
export const landedIn = (ledger: number, address: string, sequence: string) => { seen = Math.max(seen, ledger); used.set(address, sequence); };
export async function ask(tx: Parameters<typeof server.simulateTransaction>[0]) {
  for (let tries = 0; ; tries++) {
    // -32004: too many people are asking this node right now.
    const sim = await server.simulateTransaction(tx).catch((e) => { if (e?.code !== -32004 || tries === 10) throw e; });
    if (sim && (sim.latestLedger >= seen || tries === 10)) return sim;
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** Asks a testnet node to run the call without sending it. No wallet, no fee, nothing stored. */
export async function simulate<T = unknown>(contract: string, fn: string, args: xdr.ScVal[] = []): Promise<{ value: T; ledger: number }> {
  const sim = await ask(build(new Account(Keypair.random().publicKey(), "0"), contract, fn, args));
  if (rpc.Api.isSimulationError(sim)) throw explain(sim.error);
  if (!sim.result) throw new Error(`${fn} returned nothing`);
  return { value: scValToNative(sim.result.retval) as T, ledger: sim.latestLedger };
}

let kit: Promise<typeof import("@creit.tech/stellar-wallets-kit/sdk").StellarWalletsKit> | undefined;
const wallet = () =>
  (kit ??= (async () => {
    const [{ StellarWalletsKit }, { defaultModules }, { Networks: KitNetworks }] = await Promise.all([
      import("@creit.tech/stellar-wallets-kit/sdk"),
      import("@creit.tech/stellar-wallets-kit/modules/utils"),
      import("@creit.tech/stellar-wallets-kit/types"),
    ]);
    StellarWalletsKit.init({ modules: defaultModules(), network: KitNetworks.TESTNET });
    return StellarWalletsKit;
  })());

/** Keys made in this page for a visitor without a wallet. In memory only: never stored, never sent, gone on reload. */
const throwaways: Record<string, Keypair> = {};
const throwawayOf = (address: string) => Object.values(throwaways).find((k) => k.publicKey() === address);
export const isThrowaway = (address: string) => !!throwawayOf(address);
/** Makes the key for this role, or returns the one already made. Refuses any network but testnet. */
export async function throwawayKey(role = "visitor"): Promise<string> {
  await onTestnet();
  return (throwaways[role] ??= Keypair.random()).publicKey();
}
/** Signatures here are already bound to testnet by its passphrase. This also stops a wrong RPC address before a key is made or used. */
export async function assertTestnet(s: { getNetwork: () => Promise<{ passphrase: string }> }) {
  const { passphrase } = await s.getNetwork();
  if (passphrase !== Networks.TESTNET) throw new Error("This page is not connected to Stellar's test network, so it won't use a test key.");
}
/** Asked once: the address can't change while the page is open. After a failure it is asked again. */
let testnet: Promise<void> | undefined;
export const onTestnet = () => (testnet ??= assertTestnet(server).catch((e) => { testnet = undefined; throw e; }));

export const connect = async () => (await (await wallet()).authModal()).address;

export type Sim = rpc.Api.SimulateTransactionSuccessResponse;

/** Runs the call as `address` without sending it, and keeps the result so it can be sent later. */
export async function dryRun(address: string, contract: string, fn: string, args: xdr.ScVal[]): Promise<Sim> {
  const sim = await ask(build(new Account(address, "0"), contract, fn, args));
  if (rpc.Api.isSimulationError(sim)) throw explain(sim.error);
  return sim;
}

/**
 * What a call needs that the network's own dry run refuses, taken from one that works: the same call with other `args[at]`. With it the refusal gets onto the ledger.
 * What the sender signs names the exact arguments, so they are put in. Room to spare as in scripts/lib.ts, `allowanceLike`.
 */
export async function dryRunLike(address: string, contract: string, fn: string, args: xdr.ScVal[], at: number, works: xdr.ScVal): Promise<Sim> {
  const sim = await dryRun(address, contract, fn, args.map((a, i) => (i === at ? works : a))), fee = Number(sim.minResourceFee) * 2 + 1_000_000, { resources: r } = sim.transactionData.build();
  const auth = sim.result!.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXDR(a.toXDR("hex").replaceAll(works.toXDR("hex"), args[at].toXDR("hex")), "hex"));
  return {
    ...sim, result: { ...sim.result!, auth }, minResourceFee: String(fee),
    transactionData: new SorobanDataBuilder(sim.transactionData.build().toXDR()).setResources(Math.ceil(Number(r.instructions) * 1.5) + 5_000_000, Number(r.diskReadBytes) + 20_000, Number(r.writeBytes) + 5_000),
  };
}

export const exists = (address: string) => server.getAccount(address).then(() => true, () => false);
/** When the newest ledger closed, in seconds: what a contract sees as now. Asks for a transaction that doesn't exist, because `getLatestLedger` sends the whole ledger, half a megabyte. */
export const ledgerTime = async () => Number((await server.getTransaction("0".repeat(64))).latestLedgerCloseTime);

/** Creates the account on testnet and gives it free test XLM. Returns the transaction hash. `limit`: milliseconds. */
export async function fund(address: string, limit = 60_000): Promise<string> {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(address)}`, { signal: AbortSignal.timeout(limit) }).catch(() => null);
  const body = await r?.json().catch(() => null);
  if (!r?.ok || !body?.hash) throw new Error("Stellar's faucet, which gives out the test money, doesn't answer right now. That has nothing to do with our lock. Try again in a minute.");
  return body.hash;
}

/** The account with the newest sequence number that we know of. */
export async function accountOf(address: string): Promise<Account> {
  const account: Account = await server.getAccount(address).catch(async () => {
    // The SDK gives this answer for every failure. If the network can't be reached, this call says so.
    await ledgerTime();
    throw new Error("This account doesn't exist on testnet yet. Fund it with Friendbot (lab.stellar.org) and try again.");
  });
  const last = used.get(address);
  return last && BigInt(last) > BigInt(account.sequenceNumber()) ? new Account(address, last) : account;
}

/**
 * Signs with the connected wallet, sends, and waits for the ledger.
 * With `sim`, an earlier dry run is reused, so a call the contract now refuses still reaches the network and fails there.
 */
export async function submit(address: string, contract: string, fn: string, args: xdr.ScVal[], onStage: (s: string) => void, sim?: Sim) {
  const tx = build(await accountOf(address), contract, fn, args);
  return land(address, rpc.assembleTransaction(tx, withHeadroom(sim ?? (await dryRun(address, contract, fn, args)))).build(), onStage);
}

/** Lets a throwaway key hold a classic test asset and buys some with its XLM, from an offer on the network's own exchange. */
export async function buy(address: string, { code, issuer }: { code: string; issuer: string }, amount: string, memo: string) {
  const asset = new Asset(code, issuer), tx = new TransactionBuilder(await accountOf(address), { fee: FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.changeTrust({ asset })).addOperation(Operation.manageBuyOffer({ selling: Asset.native(), buying: asset, buyAmount: amount, price: "1" })).addMemo(Memo.text(memo)).setTimeout(120).build();
  if (!(await land(address, tx, () => {})).ok) throw new Error("The test asset could not be bought.");
}

async function land(address: string, ready: Transaction, onStage: (s: string) => void) {
  let signed: Parameters<typeof server.sendTransaction>[0] = ready;
  const key = throwawayOf(address);
  if (key) {
    await onTestnet();
    ready.sign(key);
  } else {
    onStage("Waiting for your wallet to sign");
    const { signedTxXdr } = await (await wallet()).signTransaction(ready.toXDR(), { networkPassphrase: Networks.TESTNET, address });
    signed = TransactionBuilder.fromXDR(signedTxXdr, Networks.TESTNET);
  }
  const sent = await server.sendTransaction(signed);
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") throw new Error(`The network did not take the transaction (${sent.status}). Try again.`);
  onStage("Sent. Waiting for the next ledger");
  const r = await server.pollTransaction(sent.hash, { attempts: 40 });
  if (r.status === "NOT_FOUND") throw new Error(`Transaction ${sent.hash} has not shown up in a ledger yet.`);
  landedIn(r.ledger, address, ready.sequence);
  // The contract error a failed call reported, e.g. 1206.
  const code = r.status === "FAILED" ? JSON.stringify(r.diagnosticEventsXdr?.map((e) => e.toJson()) ?? "").match(/"contract":(\d+)/)?.[1] : undefined;
  const value: unknown = r.status === "SUCCESS" && r.returnValue ? scValToNative(r.returnValue) : undefined;
  return { hash: sent.hash, ok: r.status === "SUCCESS", code: code ? Number(code) : null, value, inner: r.diagnosticEventsXdr ?? [], events: r.status === "SUCCESS" ? r.events.contractEventsXdr.flat() : [] };
}

export async function send(address: string, contract: string, fn: string, args: xdr.ScVal[], onStage: (s: string) => void): Promise<string> {
  const r = await submit(address, contract, fn, args, onStage);
  if (!r.ok) throw new Error(`Transaction ${r.hash} failed on the network${r.code ? ` with error ${r.code}` : ""}.`);
  return r.hash;
}

/** What a transaction moved to `who`, less what it took from them, in the token's smallest unit. For XLM this leaves the fee out. */
export function movedTo(who: string, token: string, events: xdr.ContractEvent[]): bigint {
  return events.reduce((sum, e) => {
    const { topics, data } = e.body.v0, [name, from, to] = topics.map((t) => scValToNative(t));
    if (name !== "transfer" || !e.contractId || Address.contract(e.contractId.value).toString() !== token) return sum;
    const n = BigInt(scValToNative(data));
    return sum + (to === who ? n : 0n) - (from === who ? n : 0n);
  }, 0n);
}

const REQUEST: Record<string, ["symbol", "address" | "i128" | "u32"]> = { address: ["symbol", "address"], amount: ["symbol", "i128"], request_type: ["symbol", "u32"] };
/** Arguments of Blend's `submit` for one user acting for themselves. Request types: 2 supply collateral, 4 borrow. */
export const blendRequests = (user: string, requests: { address: string; amount: bigint; request_type: number }[]) => [
  addr(user), addr(user), addr(user), xdr.ScVal.scvVec(requests.map((r) => nativeToScVal(r, { type: REQUEST }))),
];

/** SEP-40's `Asset::Stellar(address)`. */
export const stellarAsset = (id: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), addr(id)]);
