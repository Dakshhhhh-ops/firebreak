// Contract calls by name and native arguments, encoded with the spec each contract carries on-chain.
import { createHash } from "node:crypto";
import {
  Account,
  Address,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  contract,
  rpc,
  scValToNative,
  xdr,
  type Transaction,
} from "@stellar/stellar-sdk";
import { evidenceBytes, type EvidenceInput } from "./evidence.ts";

export const TESTNET_RPC = process.env.TESTNET_RPC ?? "https://soroban-testnet.stellar.org";
export const TESTNET_HORIZON = "https://horizon-testnet.stellar.org";
export const PASSPHRASE = Networks.TESTNET;

/** Bid for a place in a ledger, on top of the resource fee: 0.1 test XLM. On 24 Dec 2026 a bid of 0.001 was never included. Never used on mainnet. */
export const TESTNET_BID = 1_000_000;

export const POOL_STATUS = [
  "Admin_Active",
  "Active",
  "Admin_On_Ice",
  "On_Ice",
  "Admin_Frozen",
  "Frozen",
  "Setup",
] as const;
export const RequestType = {
  Supply: 0,
  Withdraw: 1,
  SupplyCollateral: 2,
  WithdrawCollateral: 3,
  Borrow: 4,
  Repay: 5,
  FillUserLiquidationAuction: 6,
  FillBadDebtAuction: 7,
  FillInterestAuction: 8,
  DeleteLiquidationAuction: 9,
} as const;

/** SEP-40 `Asset::Stellar(address)` in the shape the spec encoder expects. */
export const stellarAsset = (id: string) => ({ tag: "Stellar", values: [id] });
export const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
/** What the engine stores as `evidence_hash`, from public numbers. */
export const evidenceHash = (e: EvidenceInput) => sha256(evidenceBytes(e));

export type Args = Record<string, unknown>;
export interface RawTx {
  status: string;
  ledger: number;
  createdAt: string;
  envelopeXdr: string;
  resultXdr: string;
  resultMetaXdr: string;
  diagnosticEventsXdr?: string[];
}
export interface Sent {
  hash: string;
  ok: boolean;
  ledger: number;
  value: unknown;
  raw: RawTx;
}

export class SimulationError extends Error {
  /** Contract error code, when the failure is a contract error. */
  readonly code: number | null;
  constructor(label: string, detail: string) {
    super(`${label}: ${detail.slice(0, 1500)}`);
    const m = detail.match(/Error\(Contract, #(\d+)\)/);
    this.code = m ? Number(m[1]) : null;
  }
}

/** The transaction expired without being applied, so building it again can't do anything twice. */
export class LostTransaction extends Error {}

export class Chain {
  readonly server: rpc.Server;
  readonly passphrase: string;
  private specs = new Map<string, Promise<contract.Spec>>();
  /** Last sequence number seen on the ledger, by account: a node that is behind still reports the one before. */
  private used = new Map<string, bigint>();

  constructor(rpcUrl = TESTNET_RPC, passphrase: string = PASSPHRASE) {
    // Every call to the node is retried here, because one dropped connection must not end a run of an hour.
    this.server = new Proxy(new rpc.Server(rpcUrl), {
      get(server, name) {
        const v = Reflect.get(server, name);
        return typeof v === "function" ? (...args: unknown[]) => busy(async () => v.apply(server, args)) : v;
      },
    });
    this.passphrase = passphrase;
  }

  /** Call before any write, so a wrong RPC URL cannot send anything to mainnet. Chain does not call it for you. */
  async assertTestnet(): Promise<void> {
    const { passphrase } = await this.server.getNetwork();
    if (passphrase !== Networks.TESTNET || this.passphrase !== Networks.TESTNET)
      throw new Error(`refusing to run: network is "${passphrase}", not testnet`);
  }

  spec(id: string): Promise<contract.Spec> {
    let s = this.specs.get(id);
    if (!s) {
      const from = { contractId: id, rpcUrl: this.server.serverURL.toString(), networkPassphrase: this.passphrase };
      s = busy(() => contract.Client.from(from)).then((c) => c.spec);
      this.specs.set(id, s);
    }
    return s;
  }

  async callOp(id: string, fn: string, args: Args = {}): Promise<xdr.Operation> {
    const spec = await this.spec(id);
    return Operation.invokeContractFunction({ contract: id, function: fn, args: spec.funcArgsToScVals(fn, args) });
  }

  async build(source: string, op: xdr.Operation, sequence?: string): Promise<Transaction> {
    let account = new Account(source, sequence ?? "0");
    if (sequence === undefined) {
      // The SDK also says "not found" when the connection dropped, so ask a few times before believing it.
      for (let i = 1; ; i++) {
        try {
          account = await this.server.getAccount(source);
          break;
        } catch (e) {
          if (i === 6 || !/Account not found/.test(String(e))) throw e;
          await sleep(1000 * i);
        }
      }
      const used = this.used.get(source) ?? 0n;
      if (used > BigInt(account.sequenceNumber())) account = new Account(source, String(used));
    }
    const fee = String(this.passphrase === Networks.TESTNET ? TESTNET_BID : 100);
    return new TransactionBuilder(account, { fee, networkPassphrase: this.passphrase })
      .addOperation(op)
      .setTimeout(300)
      .build();
  }

  async simulate(tx: Transaction, label: string): Promise<rpc.Api.SimulateTransactionSuccessResponse> {
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new SimulationError(label, sim.error);
    return sim;
  }

  /** Read-only call. `source` matters only to functions that check auth. */
  async view<T = unknown>(id: string, fn: string, args: Args = {}, source = Keypair.random().publicKey()): Promise<T> {
    const tx = await this.build(source, await this.callOp(id, fn, args), "0");
    const sim = await this.simulate(tx, `${fn}`);
    return (await this.spec(id)).funcResToNative(fn, sim.result!.retval) as T;
  }

  /** Simulates and assembles without sending, so it can be submitted later against a changed ledger. */
  async prepare(signer: Keypair, op: xdr.Operation, label: string): Promise<Transaction> {
    const tx = await this.build(signer.publicKey(), op);
    const sim = await this.simulate(tx, label);
    if (rpc.Api.isSimulationRestore(sim)) throw new Error(`${label}: archived entries need a restore first`);
    const ready = rpc.assembleTransaction(tx, sim).build();
    ready.sign(signer);
    return ready;
  }

  /**
   * Sends and waits for inclusion. A failed transaction is returned with ok=false, not thrown: it has a hash too.
   * If it doesn't show up, the same signed transaction is sent again: it can only be applied once.
   */
  async submit(tx: Transaction): Promise<Sent> {
    const hash = Buffer.from(tx.hash()).toString("hex");
    const until = Number(tx.timeBounds?.maxTime ?? 0);
    let answer = "";
    for (const started = Date.now(); ;) {
      const expired = until > 0 && Number((await this.server.getLatestLedger()).closeTime) > until;
      let patience = 20;
      if (!expired) {
        const r = await this.server.sendTransaction(tx);
        answer = `${r.status} ${JSON.stringify(r.errorResult ?? "")}`;
        // bad_seq can also mean an earlier try was applied and only its reply was lost, so look for the hash instead of failing.
        if (r.status === "ERROR" && !/bad_seq|too_late/i.test(answer)) throw new Error(`send ${hash}: ${answer}`);
        // The node didn't take it, often because the account's previous transaction is still queued. That clears within a ledger, so look again sooner.
        if (r.status === "TRY_AGAIN_LATER") patience = 4;
      }
      const sent = await this.find(hash, patience);
      if (sent) {
        this.used.set(tx.source, BigInt(tx.sequence));
        return sent;
      }
      if (expired)
        throw new LostTransaction(`${hash} expired without being applied; the node's last answer was ${answer}`);
      if (until === 0 && Date.now() - started > 300_000)
        throw new Error(
          `${hash}: not seen after 300 s, and it has no time limit; the node's last answer was ${answer}`,
        );
    }
  }

  /** Submits what `make` builds, and builds it again only once the last one has expired. */
  async deliver(make: () => Promise<Transaction>, label: string): Promise<Sent> {
    for (let i = 1; ; i++) {
      try {
        const r = await this.submit(await make());
        if (!r.ok) throw new Error(`${label}: transaction ${r.hash} failed on-chain`);
        return r;
      } catch (e) {
        if (!(e instanceof LostTransaction) || i === 3) throw e;
        console.error(`${label}: ${e.message}; building it again`);
      }
    }
  }

  /** Waits for a transaction to be included and returns it, whoever sent it. */
  async lookup(hash: string): Promise<Sent> {
    const sent = await this.find(hash, 90);
    if (!sent) throw new Error(`${hash}: not seen on the ledger after 90 s`);
    return sent;
  }

  private async find(hash: string, seconds: number): Promise<Sent | null> {
    for (let i = 0; i < seconds; i++) {
      // shortcut: the underscore method is the SDK's unparsed answer, which the public getTransaction can't give and deployments/evidence saves as is; revisit on an SDK major bump.
      const raw = await this.server._getTransaction(hash);
      const parsed = raw.status === "NOT_FOUND" ? raw : await this.server.getTransaction(hash);
      // The public call can reach a node that is behind the first one, so both must have seen the transaction.
      if (raw.status !== "NOT_FOUND" && parsed.status !== "NOT_FOUND") {
        const value =
          parsed.status === "SUCCESS" && "returnValue" in parsed && parsed.returnValue
            ? scValToNative(parsed.returnValue as xdr.ScVal)
            : undefined;
        // Kept as the node sent it, extra fields included: the node sends createdAt as a string, though the SDK types it as a number.
        // `ledger!`: the RPC sets ledger on every SUCCESS or FAILED answer, and NOT_FOUND was ruled out above.
        return { hash, ok: raw.status === "SUCCESS", ledger: raw.ledger!, value, raw: raw as unknown as RawTx };
      }
      await sleep(1000);
    }
    return null;
  }

  async send(signer: Keypair, op: xdr.Operation, label: string): Promise<Sent> {
    return this.deliver(() => this.prepare(signer, op, label), label);
  }

  async invoke(signer: Keypair, id: string, fn: string, args: Args = {}): Promise<Sent> {
    return this.send(signer, await this.callOp(id, fn, args), fn);
  }

  /**
   * Hash of the code a contract is made of, from its own instance entry. Null if the contract is missing.
   * Throws if it borrows its code from another contract: whoever controls that one could change it.
   */
  async wasmHash(id: string): Promise<string | null> {
    let executable;
    try {
      ({ executable } = await this.server.getContractInstance(id));
    } catch (e) {
      if (/not.*found|Could not obtain/i.test(JSON.stringify(e) + String(e))) return null;
      throw e;
    }
    if (executable.type !== "contractExecutableWasm")
      throw new Error(`${id} has no code of its own, but ${executable.type}`);
    return Buffer.from(executable.wasmHash.value).toString("hex");
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Retries what a busy public RPC node refuses for now, e.g. "preflight queue full; retry later" (-32004). */
export async function busy<T>(call: () => Promise<T>, tries = 12): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await call();
    } catch (e) {
      const transient =
        (e as { code?: number }).code === -32004 ||
        /retry later|fetch failed|ECONNRESET|ETIMEDOUT|socket hang up|50[234]/i.test(
          String((e as Error)?.message ?? e),
        );
      if (!transient || i >= tries) throw e;
      await sleep(1000 * 2 ** Math.min(i, 5));
    }
  }
}

/** True when the saved envelope really hashes to `hash` on testnet. Needs no network. */
export function envelopeMatches(envelopeXdr: string, hash: string): boolean {
  return Buffer.from(TransactionBuilder.fromXDR(envelopeXdr, PASSPHRASE).hash()).toString("hex") === hash;
}

/** The first error a failed transaction reported on-chain, e.g. "contract #1206" or "auth invalid_action". */
export function onChainError(diagnosticEventsXdr: string[]): string | null {
  for (const e of diagnosticEventsXdr) {
    const event = xdr.DiagnosticEvent.fromXDR(e, "base64").toJson() as {
      event: { body: { v0?: { topics: { symbol?: string; error?: Record<string, unknown> }[] } } };
    };
    const topics = event.event.body.v0?.topics ?? [];
    const error = topics[0]?.symbol === "error" && topics[1]?.error;
    if (error) {
      const [kind, code] = Object.entries(error)[0];
      return kind === "contract" ? `contract #${code}` : `${kind} ${code}`;
    }
  }
  return null;
}

export const deployOp = (deployer: string, wasmHash: string, salt: Uint8Array, constructorArgs: xdr.ScVal[]) =>
  Operation.createCustomContract({
    address: new Address(deployer),
    wasmHash: Buffer.from(wasmHash, "hex"),
    salt,
    constructorArgs,
  });

export const isContractId = (s: unknown): s is string => typeof s === "string" && StrKey.isValidContract(s);
