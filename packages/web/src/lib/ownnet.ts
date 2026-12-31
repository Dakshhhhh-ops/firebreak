// The network side of "Open your own pool": sends a visitor's calls with keys made in this browser. Test network only.
import {
  Address,
  Asset,
  authorizeEntry,
  type Keypair,
  Networks,
  Operation,
  rpc,
  scValToNative,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  hash as sha256,
  xdr,
} from "@stellar/stellar-sdk";
import {
  accountOf,
  addr,
  ask,
  blendRequests,
  dryRun,
  dryRunLike,
  landedIn,
  onTestnet,
  server,
  type Sim,
} from "./chain";
import { explain, reported } from "./errors";
import { hex } from "./format";
import { sleep } from "./sleep";

/** Stroops offered for each operation, 0.1 test XLM. A bid of 0.001 was never included on 24 Dec 2026. */
const BID = 1_000_000;
/** Seconds in which a transaction has to land. After that it can never land, and is built anew. */
const LIFE = 60;

/** A transaction that was signed. Kept before it is sent, so that whoever leaves the page can find it again. */
export interface Signed {
  hash: string;
  until: number;
}
export interface Landed {
  hash: string;
  ok: boolean;
  code: number | null;
  value?: unknown;
  events: xdr.ContractEvent[];
  ledger: number;
}
/** `on`: a contract, or the hash of code to make one from. `salt` only then. */
export interface Call {
  on: string;
  fn: string;
  args: xdr.ScVal[];
  salt?: string;
}
/** It ran out of time without being applied, so doing it again can't do it twice. */
export class Expired extends Error {}

/** A browser has no Buffer. */
export const bytes = (x: string) => Uint8Array.from(x.match(/../g) ?? [], (b) => parseInt(b, 16));
export const struct = (o: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(
    Object.keys(o)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: o[k] })),
  );

/** Where a contract will be: it follows from the wallet that makes it and the salt. */
export function addressOf(deployer: string, salt: string): string {
  const contractIdPreimage = xdr.ContractIdPreimage.contractIdPreimageFromAddress(
    new xdr.ContractIdPreimageFromAddress({ address: new Address(deployer).toScAddress(), salt: bytes(salt) }),
  );
  const whole = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: sha256(new TextEncoder().encode(Networks.TESTNET)),
      contractIdPreimage,
    }),
  );
  return Address.contract(sha256(whole.toXDR())).toString();
}

const op = (as: string, { on, fn, args, salt }: Call, auth?: xdr.SorobanAuthorizationEntry[]) =>
  salt
    ? Operation.createCustomContract({
        address: new Address(as),
        wasmHash: bytes(on),
        salt: bytes(salt),
        constructorArgs: args,
        auth,
      })
    : Operation.invokeContractFunction({ contract: on, function: fn, args, auth });

/** Room to spare: calls that land in the same ledger make each other's entries larger, and a dry run leaves out the check of a signature. */
function roomy(sim: Sim): Sim {
  const { resources: r } = sim.transactionData.build(),
    fee = Math.ceil(Number(sim.minResourceFee) * 1.3) + 500_000;
  return {
    ...sim,
    minResourceFee: String(fee),
    transactionData: new SorobanDataBuilder(sim.transactionData.build().toXDR())
      .setResources(
        Math.ceil(Number(r.instructions) * 1.2) + 5_000_000,
        Number(r.diskReadBytes) + 10_000,
        Number(r.writeBytes) + 3_000,
      )
      .setResourceFee(String(fee)),
  };
}

/** Sends a call as `as`, from the account `from`. If they differ, `as` signs only this call, so several calls of one owner can go out in the same moment. */
export async function call(
  as: Keypair,
  from: Keypair,
  what: Call,
  note: (s: Signed) => void,
  given?: Sim,
): Promise<Landed> {
  await onTestnet();
  const me = as.publicKey(),
    payer = from.publicKey();
  const draft = async () => {
    const tx = new TransactionBuilder(await accountOf(payer), { fee: String(BID), networkPassphrase: Networks.TESTNET })
      .addOperation(op(me, what))
      .setTimeout(LIFE)
      .build();
    if (given) return rpc.assembleTransaction(tx, given).build();
    const sim = await ask(tx);
    if (rpc.Api.isSimulationError(sim)) throw explain(sim);
    const room = roomy(sim),
      signed = await Promise.all(
        sim.result!.auth.map((entry) =>
          entry.credentials.type === "sorobanCredentialsSourceAccount"
            ? entry
            : authorizeEntry(entry, as, sim.latestLedger + 100, Networks.TESTNET),
        ),
      );
    return rpc.assembleTransaction(tx, { ...room, result: { ...sim.result!, auth: signed } }).build();
  };
  const tx = await draft();
  tx.sign(from);
  return deliver(tx, note);
}

/** Sends operations of Stellar's classic kind in one transaction that all `signers` sign. The first one pays. */
export async function classic(signers: Keypair[], ops: xdr.Operation[], note: (s: Signed) => void): Promise<Landed> {
  await onTestnet();
  const b = new TransactionBuilder(await accountOf(signers[0].publicKey()), {
    fee: String(BID),
    networkPassphrase: Networks.TESTNET,
  }).setTimeout(LIFE);
  for (const o of ops) b.addOperation(o);
  const tx = b.build();
  tx.sign(...signers);
  return deliver(tx, note);
}

async function deliver(tx: Transaction, note: (s: Signed) => void): Promise<Landed> {
  const signed = { hash: hex(tx.hash()), until: Number(tx.timeBounds!.maxTime) };
  note(signed);
  for (let i = 0; ; i++) {
    const sent = await server.sendTransaction(tx).catch(() => null);
    if (sent?.status === "ERROR")
      throw new Expired(
        `The network did not take the transaction: ${sent.errorResult?.result.type ?? "no reason given"}.`,
      );
    if (sent && sent.status !== "TRY_AGAIN_LATER") break;
    if (i === 8) break; // it may have got through all the same, and only the answer was lost
    await sleep(1500);
  }
  const r = await find(signed, tx.source, tx.sequence);
  if (!r) throw new Expired("The network was too busy to take the transaction.");
  return r;
}

/** Waits until a transaction has landed, or null once it never can. */
export async function find({ hash, until }: Signed, payer?: string, sequence?: string): Promise<Landed | null> {
  for (let lost = 0; ;) {
    const r = await server.getTransaction(hash).catch((e) => {
      if (++lost > 20) throw e;
      return null;
    });
    if (r && r.status !== "NOT_FOUND") {
      if (payer && sequence) landedIn(r.ledger, payer, sequence);
      const ok = r.status === "SUCCESS";
      return {
        hash,
        ok,
        code: ok ? null : (reported(r.diagnosticEventsXdr ?? [])?.code ?? null),
        value: ok && r.returnValue ? scValToNative(r.returnValue) : undefined,
        events: ok ? r.events.contractEventsXdr.flat() : [],
        ledger: r.ledger,
      };
    }
    if (r) {
      lost = 0;
      if (Number(r.latestLedgerCloseTime) > until) return null;
    }
    await sleep(1000);
  }
}

/** Which pool Blend's factory would make now. Nothing is sent. */
export const wouldReturn = async (as: string, { on, fn, args }: Call): Promise<unknown> =>
  scValToNative((await dryRun(as, on, fn, args)).result!.retval);

/**
 * What a loan at `on` needs that the network's own dry run refuses. It comes from the same request at the lock with a tiny loan, which works. So the refusal gets onto the ledger, where anybody can look it up.
 * Null if the tiny one is refused too.
 */
export async function likeTiny(
  who: string,
  lock: string,
  on: string,
  requests: (loan: bigint) => Parameters<typeof blendRequests>[1],
  loan: bigint,
): Promise<Sim | null> {
  const args = blendRequests(who, requests(loan)),
    sim = await dryRunLike(who, lock, "submit", args, 3, blendRequests(who, requests(1_000n))[3]).catch(() => null);
  if (!sim || on === lock) return sim;
  const root = new xdr.SorobanAuthorizedInvocation({
    subInvocations: [],
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: new Address(on).toScAddress(), functionName: "submit", args }),
    ),
  });
  return {
    ...sim,
    result: {
      ...sim.result!,
      auth: [
        new xdr.SorobanAuthorizationEntry({
          credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
          rootInvocation: root,
        }),
      ],
    },
  };
}

/** The hash of the code a contract runs, or null if there is none. */
export async function codeOf(id: string): Promise<string | null> {
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(id).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const {
    entries: [e],
  } = await server.getLedgerEntries(key);
  const { executable } =
    (
      e?.val as unknown as {
        contractData?: { val: { instance: { executable: { type: string; wasmHash: { value: Uint8Array } } } } };
      }
    )?.contractData?.val.instance ?? {};
  return executable?.type === "contractExecutableWasm" ? hex(executable.wasmHash.value) : null;
}

export { addr, Asset, Operation };
