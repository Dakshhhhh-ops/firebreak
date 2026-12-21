// Testnet chain access: raw @stellar/stellar-sdk + Stellar Wallets Kit.
// shortcut: calls contracts directly instead of packages/sdk, swap to @firebreak/sdk once it is published.
import { Account, Address, BASE_FEE, Contract, Keypair, Networks, rpc, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { StellarWalletsKit } from "@creit.tech/stellar-wallets-kit/sdk";
import { defaultModules } from "@creit.tech/stellar-wallets-kit/modules/utils";
import { Networks as KitNetworks } from "@creit.tech/stellar-wallets-kit/types";

export const TESTNET_RPC = import.meta.env.VITE_TESTNET_RPC ?? "https://soroban-testnet.stellar.org";
export const PASSPHRASE = Networks.TESTNET;
export const expertTx = (hash: string, net: "testnet" | "public" = "testnet") => `https://stellar.expert/explorer/${net}/tx/${hash}`;
export const expertContract = (id: string, net: "testnet" | "public" = "testnet") => `https://stellar.expert/explorer/${net}/contract/${id}`;

const server = () => new rpc.Server(TESTNET_RPC);

let kitReady = false;
function kit() {
  if (!kitReady) {
    StellarWalletsKit.init({ modules: defaultModules(), network: KitNetworks.TESTNET });
    kitReady = true;
  }
  return StellarWalletsKit;
}

export async function connectWallet(): Promise<string> {
  const { address } = await kit().authModal();
  return address;
}

/** Read-only contract call via simulation (no signature, no fee). */
export async function simulateRead(contractId: string, fn: string, args: xdr.ScVal[] = []): Promise<unknown> {
  const source = new Account(Keypair.random().publicKey(), "0");
  const tx = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(fn, ...args))
    .setTimeout(30)
    .build();
  const sim = await server().simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  if (!sim.result) throw new Error(`${fn} returned no value`);
  return scValToNative(sim.result.retval);
}

/** Blend v2 pool status from get_config().status. */
export async function readPoolStatus(poolId: string): Promise<number> {
  const cfg = (await simulateRead(poolId, "get_config")) as { status?: number | bigint };
  if (cfg?.status === undefined) throw new Error("get_config has no status field");
  return Number(cfg.status);
}

/** Build, simulate, sign with the connected wallet, send, and wait. Returns the tx hash. */
export async function invokeSigned(address: string, contractId: string, fn: string, args: xdr.ScVal[], onStage?: (s: string) => void): Promise<string> {
  const s = server();
  onStage?.("building");
  const account = await s.getAccount(address);
  const built = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(fn, ...args))
    .setTimeout(60)
    .build();
  onStage?.("simulating");
  const prepared = await s.prepareTransaction(built);
  onStage?.("waiting for wallet signature");
  const { signedTxXdr } = await kit().signTransaction(prepared.toXDR(), { networkPassphrase: PASSPHRASE, address });
  onStage?.("submitting");
  const sent = await s.sendTransaction(TransactionBuilder.fromXDR(signedTxXdr, PASSPHRASE));
  if (sent.status === "ERROR") throw new Error(`send failed: ${sent.errorResult?.toXDR("base64") ?? "unknown"}`);
  onStage?.("confirming");
  for (let i = 0; i < 30; i++) {
    const r = await s.getTransaction(sent.hash);
    if (r.status === rpc.Api.GetTransactionStatus.SUCCESS) return sent.hash;
    if (r.status === rpc.Api.GetTransactionStatus.FAILED) throw Object.assign(new Error("transaction failed on chain"), { hash: sent.hash });
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw Object.assign(new Error("not confirmed after 60 s"), { hash: sent.hash });
}

export const addr = (id: string) => new Address(id).toScVal();
