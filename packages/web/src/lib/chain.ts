// Testnet access. Contract IDs always come from deployments/testnet.json.
import { Account, Address, BASE_FEE, Contract, Keypair, Networks, rpc, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";

const RPC = import.meta.env.VITE_TESTNET_RPC ?? "https://soroban-testnet.stellar.org";
const server = new rpc.Server(RPC);

export const addr = (id: string) => new Address(id).toScVal();
export const u32 = (n: number) => xdr.ScVal.scvU32(n);

/** Firebreak's own error codes, from contracts/firebreak-policy/src/types.rs. */
const ERRORS: Record<number, [string, string]> = {
  1: ["NoPolicy", "The DAO has not written a policy for this asset."],
  3: ["NotTripped", "The evidence for an emergency isn't there."],
  4: ["AlreadyOpen", "An incident is already open and the pool is already as strict as the policy asks."],
  5: ["NoOpenIncident", "There is no open incident to close."],
  6: ["HoldNotElapsed", "The minimum waiting time after the freeze has not passed."],
  7: ["NotRecovered", "The price has not been back to normal for long enough."],
  8: ["GuardianRejected", "The guardian or the pool refused the change."],
  9: ["GuardianNotReady", "The guardian is not set up for this pool."],
};
export class Refused extends Error {
  constructor(readonly code: number) {
    super(ERRORS[code]?.[1] ?? `The contract returned error ${code}.`);
  }
  get label() {
    return `${ERRORS[this.code]?.[0] ?? "Contract error"} (error ${this.code})`;
  }
}
function explain(detail: string): Error {
  const m = detail.match(/Error\(Contract, #(\d+)\)/);
  return m ? new Refused(Number(m[1])) : new Error(detail.split("\n")[0].slice(0, 200));
}

function build(source: Account, contract: string, fn: string, args: xdr.ScVal[]) {
  return new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(contract).call(fn, ...args)).setTimeout(120).build();
}

/** Asks a testnet node to run the call without sending it. No wallet, no fee, nothing stored. */
export async function simulate<T = unknown>(contract: string, fn: string, args: xdr.ScVal[] = []): Promise<{ value: T; ledger: number }> {
  const sim = await server.simulateTransaction(build(new Account(Keypair.random().publicKey(), "0"), contract, fn, args));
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

export const connect = async () => (await (await wallet()).authModal()).address;

/** Signs with the connected wallet, sends, waits for the ledger. */
export async function send(address: string, contract: string, fn: string, args: xdr.ScVal[], onStage: (s: string) => void): Promise<string> {
  const account = await server.getAccount(address).catch(() => {
    throw new Error("This account doesn't exist on testnet yet. Fund it with Friendbot (lab.stellar.org) and try again.");
  });
  const ready = await server.prepareTransaction(build(account, contract, fn, args)).catch((e) => {
    throw explain(String(e.message ?? e));
  });
  onStage("Waiting for your wallet to sign");
  const { signedTxXdr } = await (await wallet()).signTransaction(ready.toXDR(), { networkPassphrase: Networks.TESTNET, address });
  const sent = await server.sendTransaction(TransactionBuilder.fromXDR(signedTxXdr, Networks.TESTNET));
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") throw new Error(`The network did not take the transaction (${sent.status}). Try again.`);
  onStage("Sent. Waiting for the next ledger");
  const r = await server.pollTransaction(sent.hash, { attempts: 40 });
  if (r.status !== "SUCCESS") throw new Error(`Transaction ${sent.hash} ended as ${r.status}.`);
  return sent.hash;
}

/** SEP-40's `Asset::Stellar(address)`. */
export const stellarAsset = (id: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), addr(id)]);
