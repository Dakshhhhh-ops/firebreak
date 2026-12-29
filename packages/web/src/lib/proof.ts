// Our main claims, each with a check that runs in the visitor's browser. Transactions come from Horizon, which keeps them; the RPC keeps about a week.
// A check answers pass or fail. It throws when it could not look, and the page then says "couldn't check", never "confirmed".
import {
  Address,
  buildAuthorizationEntryPreimage,
  contract,
  hash,
  Keypair,
  Networks,
  scValToNative,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Chain, MAINNET_RPC_BACKUP } from "../../../census/src/chain";
import { BLEND_POOL_WASM } from "../../../census/src/lock";
import { checkPool, KNOWN_V2_POOLS, type PoolRow } from "../../../census/src/pool";
import { signersNeeded } from "../../../census/src/signers";
import { liveTransport, type Transport } from "../../../census/src/transport";
import type { Census, Deployment, Replay, Tx } from "./data";
import { asDoor, NINE } from "./door";
import { reported } from "./errors";
import { dateTime, int, usd, usdShort } from "./format";
import { hex } from "./helpers";
import { OWNER_RECORD } from "./owner-record";
import { borrowsOf } from "./replay";

export interface Finding {
  pass: boolean;
  detail: string;
}
export interface Link {
  label: string;
  href: string;
}
export interface Claim {
  id: string;
  part: "lock" | "mainnet" | "testnet";
  /** The title in a few words, for the list at the top of the page. */ short: string;
  title: string;
  how: string;
  links: Link[];
  check: (c: Ctx) => Promise<Finding>;
}
export interface Ctx {
  mainnet: Chain;
  testnet: Chain;
}
/** What a transaction returned and the events it wrote, as XDR. Made by lockResults in scripts/build-data.mjs from deployments/evidence. */
export interface Saved {
  value: string;
  events: string[];
}
/** deployments/testnet-door.json as scripts/build-data.mjs leaves it, or deployments/testnet-worst-price.json with the new version of the lock. */
export interface LockRecord {
  accounts: { dao: string };
  contracts: Record<string, Made>;
  loans: { token: string; amount: string; usd: number }[];
  story?: { steps: { step: string; pool?: string; tx: { hash: string } }[] };
}
interface Made {
  id: string;
  wasm_sha256: string | null;
  tx?: string | null;
}
export interface Recorded {
  deployment: Deployment | null;
  census: Census | null;
  replay: Replay | null;
  lock?: LockRecord | null;
  worst?: LockRecord | null;
  v3?: LockRecord | null;
  liquidation?: LiquidationRecord | null;
  results?: Record<string, Saved> | null;
}

/** Two liquidation fills at lock v3: deployments/testnet-liquidation-v3.json, as packages/web/scripts/build-data.mjs keeps it. */
export interface LiquidationRecord {
  contracts: { lock: string; pool: string; collateral: string };
  prices: { normal: number; low: number };
  wallets: Record<"borrower_crash" | "borrower_pushed" | "liquidator_crash" | "liquidator_pushed", string>;
  passed: { step: string; answer: string; tx: { hash: string; ledger: number; ok: boolean } };
  refused: { step: string; answer: string; tx: { hash: string; ledger: number; ok: boolean } };
}

const TRIES = 4;
export const testnetChain = (t: Transport = liveTransport({}, TRIES)) =>
  new Chain(t, "https://soroban-testnet.stellar.org", "https://horizon-testnet.stellar.org", Networks.TESTNET);
export const liveCtx = (
  main: Transport = liveTransport({}, TRIES, MAINNET_RPC_BACKUP),
  test: Transport = liveTransport({}, TRIES),
): Ctx => ({
  mainnet: new Chain(main),
  testnet: testnetChain(test),
});

const explorer = (net: "public" | "testnet", kind: "tx" | "contract" | "account", id: string) =>
  `https://stellar.expert/explorer/${net}/${kind}/${id}`;
const FIXED = KNOWN_V2_POOLS["FixedV2.1"];
const fail = (detail: string): Finding => ({ pass: false, detail });
const pass = (detail: string): Finding => ({ pass: true, detail });

interface HorizonTx {
  hash: string;
  successful: boolean;
  ledger: number;
  created_at: string;
  source_account: string;
  envelope_xdr: string;
  result_xdr: string;
  signatures: string[];
}
export interface Seen {
  hash: string;
  ok: boolean;
  result: string;
  ledger: number;
  at: string;
  source: string;
  contract: string;
  fn: string;
  args: unknown[];
  envelopeSigners: (keys: string[]) => string[];
  authSigners: (keys: string[]) => string[];
}

async function fetchTx(c: Chain, id: string) {
  const { status, body } = (await c.t.getJson(`${c.horizonUrl}/transactions/${id}`)) as {
    status: number;
    body: HorizonTx;
  };
  if (status !== 200)
    throw new Error("The network no longer has this transaction. Test networks are wiped from time to time.");
  const tx = TransactionBuilder.fromXDR(body.envelope_xdr, c.passphrase),
    digest = tx.hash();
  if (hex(digest) !== id) throw new Error("The answer is about another transaction.");
  return { tx, body, digest };
}

/**
 * The contract a transaction created, from which code and with which arguments. A contract can show the right hash today and still hold data that
 * other code put there first. One created directly from the published code can't: see "Planted storage" in docs/handoff/contracts.md.
 */
export async function readCreation(
  c: Chain,
  id: string,
): Promise<{ ok: boolean; contract: string; wasm: string | null; args: unknown[] }> {
  const { tx, body } = await fetchTx(c, id),
    op = tx.operations[0];
  const f = tx.operations.length === 1 && op.type === "invokeHostFunction" ? op.func : null;
  if (f?.type !== "hostFunctionTypeCreateContractV2")
    throw new Error("This transaction did not create a contract directly.");
  const made = f.createContractV2;
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({ networkId: hash(c.passphrase), contractIdPreimage: made.contractIdPreimage }),
  );
  return {
    ok: body.successful,
    contract: StrKey.encodeContract(hash(preimage.toXDR())),
    args: made.constructorArgs.map(scValToNative),
    wasm: made.executable.type === "contractExecutableWasm" ? hex(made.executable.wasmHash.value) : null,
  };
}

/** One contract call from Horizon, read out of its signed envelope rather than taken from our own notes. */
export async function readTx(c: Chain, id: string): Promise<Seen> {
  const { tx, body, digest } = await fetchTx(c, id);
  const op = tx.operations[0];
  if (op?.type !== "invokeHostFunction" || op.func.type !== "hostFunctionTypeInvokeContract")
    throw new Error("This transaction is not a contract call.");
  const call = op.func.invokeContract;
  const valid = (keys: string[], signed: Uint8Array, signatures: Uint8Array[]) =>
    keys.filter((k) => signatures.some((s) => Keypair.fromPublicKey(k).verify(signed as Buffer, s as Buffer)));
  return {
    hash: id,
    ok: body.successful,
    result: body.result_xdr,
    ledger: body.ledger,
    at: body.created_at,
    source: body.source_account,
    contract: Address.fromScAddress(call.contractAddress).toString(),
    fn: String(call.functionName),
    args: call.args.map(scValToNative),
    envelopeSigners: (keys) =>
      valid(
        keys,
        digest,
        body.signatures.map((s) => Uint8Array.from(atob(s), (x) => x.charCodeAt(0))),
      ),
    authSigners: (keys) => [
      ...new Set(
        (op.auth ?? []).flatMap((a) => {
          const cred = a.credentials as unknown as { address?: Cred; addressV2?: Cred },
            who = cred.address ?? cred.addressV2;
          if (!who) return [];
          const payload = hash(buildAuthorizationEntryPreimage(a, who.signatureExpirationLedger, c.passphrase).toXDR());
          return valid(
            keys,
            payload,
            ((scValToNative(who.signature) ?? []) as { signature: Uint8Array }[]).map((s) => s.signature),
          );
        }),
      ),
    ],
  };
}
interface Cred {
  signatureExpirationLedger: number;
  signature: xdr.ScVal;
}

/**
 * What a call returned and which tokens it moved. The RPC forgets both after about a week, but the ledger keeps a hash of them for good.
 * So the page brings a copy, and the copy counts only if its hash is the one in the network's result. Null if it isn't.
 */
export function outcomeOf(
  t: Seen,
  saved: Saved | undefined,
): { value: unknown; moved: { token: string; from: string; to: string; amount: bigint }[] } | null {
  if (!saved) throw new Error("The page has no copy of this result.");
  const returnValue = xdr.ScVal.fromXDR(saved.value, "base64"),
    events = saved.events.map((e) => xdr.ContractEvent.fromXDR(e, "base64"));
  const { result } = xdr.TransactionResult.fromXDR(t.result, "base64").toJson() as {
    result: { tx_success?: { op_inner?: { invoke_host_function?: { success?: string } } }[] };
  };
  if (
    result.tx_success?.[0].op_inner?.invoke_host_function?.success !==
    hex(hash(new xdr.InvokeHostFunctionSuccessPreImage({ returnValue, events }).toXDR()))
  )
    return null;
  const moved = events.flatMap((e) => {
    const { topics, data } = (e.body as unknown as { v0: { topics: xdr.ScVal[]; data: xdr.ScVal } }).v0,
      [name, from, to] = topics.map(scValToNative);
    return name === "transfer"
      ? [
          {
            token: StrKey.encodeContract((e.contractId as unknown as { value: Uint8Array }).value),
            from,
            to,
            amount: BigInt(scValToNative(data)),
          },
        ]
      : [];
  });
  return { value: scValToNative(returnValue), moved };
}

/** Runs code that another contract's entry names. That one can be swapped, so a claim about its hash fails. */
export class Borrowed extends Error {}

/** The code a contract owns, downloaded and hashed here. The hash comes from the contract's own entry, never through a borrowed one. */
async function codeOf(c: Chain, id: string) {
  const inst = await c.instance(id);
  if (inst?.borrowed) throw new Borrowed(`${id.slice(0, 5)}… runs code borrowed from another contract.`);
  if (!inst?.wasm) throw new Error(`The network has no contract ${id.slice(0, 5)}… any more.`);
  const key = [0, 0, 0, 7, ...inst.wasm.match(/../g)!.map((b) => parseInt(b, 16))];
  const r = (await c.t.rpc(c.rpcUrl, "getLedgerEntries", { keys: [btoa(String.fromCharCode(...key))] })) as {
    entries?: { xdr: string }[];
  };
  const entry =
    r.entries?.[0] &&
    (xdr.LedgerEntryData.fromXDR(r.entries[0].xdr, "base64") as unknown as { contractCode?: { code: Uint8Array } })
      .contractCode;
  if (!entry) throw new Error("The network did not return the contract's code.");
  const bytes = new Uint8Array(entry.code),
    sha = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  return { sha, bytes };
}

/** The account from the ledger itself, by the RPC server. Horizon's page for accounts of the test network answered 500 for hours on 28 December 2026. */
async function accountEntry(
  c: Chain,
  id: string,
): Promise<{ signers: { key: string; weight: number }[]; thresholds: { med_threshold: number } } | null> {
  const key = xdr.LedgerKey.account(
    new xdr.LedgerKeyAccount({ accountId: Keypair.fromPublicKey(id).xdrAccountId() }),
  ).toXDR("base64");
  const r = (await c.t.rpc(c.rpcUrl, "getLedgerEntries", { keys: [key] })) as { entries?: { xdr: string }[] },
    e = r.entries?.[0];
  if (!e) return null;
  const { thresholds, signers } = (xdr.LedgerEntryData.fromXDR(e.xdr, "base64") as any).account,
    [own, , med] = thresholds.value as Uint8Array;
  return {
    signers: [
      { key: id, weight: own },
      ...signers
        .filter((x: { key: { type: string } }) => x.key.type === "signerKeyTypeEd25519")
        .map((x: { key: { ed25519: { value: Uint8Array } }; weight: number }) => ({
          key: StrKey.encodeEd25519PublicKey(x.key.ed25519.value as Buffer),
          weight: x.weight,
        })),
    ],
    thresholds: { med_threshold: med },
  };
}

const keysOf = async (c: Chain, account: string) => {
  const a = await c.account(account).catch(() => accountEntry(c, account));
  if (!a) throw new Error("The account could not be read.");
  return { keys: a.signers.filter((s) => s.weight > 0).map((s) => s.key), needed: a.thresholds.med_threshold };
};

/** The number of the contract error, while the RPC still has the transaction. */
async function errorCode(c: Chain, id: string): Promise<string | null> {
  try {
    const r = (await c.t.rpc(c.rpcUrl, "getTransaction", { hash: id })) as { diagnosticEventsXdr?: string[] };
    return (
      reported((r.diagnosticEventsXdr ?? []).map((e) => xdr.DiagnosticEvent.fromXDR(e, "base64")))?.code.toString() ??
      null
    );
  } catch {
    return null;
  }
}

/** Null if a contract owns the recorded code and was created directly from it with these arguments. Otherwise what is wrong. */
async function wrongCode(c: Chain, name: string, x: Made, args: readonly unknown[]): Promise<Finding | null> {
  const { sha } = await codeOf(c, x.id);
  if (sha !== x.wasm_sha256)
    return fail(
      `The ${name} ${x.id.slice(0, 5)}… runs ${sha.slice(0, 12)}…, not ${String(x.wasm_sha256).slice(0, 12)}….`,
    );
  if (!x.tx) throw new Error("The record doesn't name the transaction that created it.");
  const made = await readCreation(c, x.tx);
  return made.ok && made.contract === x.id && made.wasm === sha && String(made.args) === String(args)
    ? null
    : fail(`The ${name} ${x.id.slice(0, 5)}… was not created directly from this code for the right owner.`);
}

/** `min_collateral` of a pool while the lock is closed: the largest number a contract can store. */
const CLOSED = 2n ** 127n - 1n;

interface Asked {
  address: string;
  amount: bigint;
  request_type: number;
}
/** One loan request and nothing else in the call. Blend's request type 4 is a loan. */
const isLoan = (t: Seen, on: string, token: string, amount: string) => {
  const asked = t.args[3] as Asked[] | undefined;
  return (
    t.contract === on &&
    t.fn === "submit" &&
    asked?.length === 1 &&
    asked[0].address === token &&
    String(asked[0].amount) === amount &&
    asked[0].request_type === 4
  );
};
/** Reads one request for a recorded loan. `paid` is what left the pool for the borrower. Null if it was another request, or if the network's result isn't ours. */
async function askedFor(
  c: Ctx,
  id: string,
  on: string,
  pool: string,
  token: string,
  amount: string,
  results: Recorded["results"],
) {
  const t = await readTx(c.testnet, id),
    o = outcomeOf(t, results?.[id]);
  if (!o || !t.ok || !isLoan(t, on, token, amount)) return null;
  return {
    ledger: t.ledger,
    value: o.value as unknown[],
    moved: o.moved.length,
    paid: o.moved
      .filter((m) => m.token === token && m.from === pool && m.to === t.args[0])
      .reduce((n, m) => n + m.amount, 0n),
  };
}

/** The new version of the lock, which also looks at the worst of the last 20 prices. None if the record or one of the transactions is missing. */
/** `id` and `who` tell lock v3 (deployments/testnet-lock-v3.json) and the 28 December lock (testnet-worst-price.json) apart. */
function newLockClaims(
  r: LockRecord | null | undefined,
  results: Recorded["results"],
  { id, who, file }: { id: string; who: string; file: string },
): Claim[] {
  const Who = who[0].toUpperCase() + who.slice(1);
  const hashOf = (start: string, pool: string) =>
    r?.story?.steps.find((s) => s.step.startsWith(start) && s.pool === pool)?.tx.hash;
  const lieA = hashOf("Feed A says", "both"),
    lieB = hashOf("Feed B says", "both"),
    paid = hashOf("THE ATTACK", "present"),
    refused = hashOf("THE ATTACK", "new"),
    loss = hashOf("A LOSS", "new");
  if (!r || !lieA || !lieB || !paid || !refused || !loss) return [];
  const { feed_a, feed_b, engine, present_pool, present_lock, new_pool, new_lock } = r.contracts,
    loan = r.loans[0],
    token = r.contracts[loan.token].id;
  const tx = (label: string, id: string): Link => ({ label, href: explorer("testnet", "tx", id) });
  const dollars = `$${loan.usd.toFixed(2)}`,
    tokens = `${(Number(loan.amount) / 1e7).toFixed(2)} test XLM`,
    other = fail(
      "One of these transactions is not the one we wrote down, or its result on the network is not our copy.",
    );
  return [
    {
      id: `${id}-code`,
      part: "lock",
      short: `${Who}: runs our published code`,
      title: `${Who} on testnet runs the code in our repository`,
      how: `Downloads the contract's own code, hashes it here and compares it with ${file}. Then checks that it was created directly from that code, for the right owner and pool.`,
      links: [
        { label: Who, href: explorer("testnet", "contract", new_lock.id) },
        {
          label: "Published hash",
          href: `https://github.com/Dakshhhhh-ops/firebreak/blob/main/${file}`,
        },
      ],
      check: async (c) =>
        (await wrongCode(c.testnet, who, new_lock, [r.accounts.dao, new_pool.id, engine.id])) ??
        pass(`It owns this code and was created directly from it: ${String(new_lock.wasm_sha256).slice(0, 12)}….`),
    },
    {
      id: `${id}-refused`,
      part: "lock",
      short: `${Who}: refused when both sources lied suddenly`,
      title: `Both price sources lied suddenly: the earlier lock paid ${dollars}, ${who} refused the same loan`,
      how: `Reads the calls that turned both sources false, the two equal requests and how they ended. That the 19 prices before were true is in our record and is not checked here. ${NINE}`,
      links: [
        tx(`Refused by ${who}`, refused),
        tx("Paid by the earlier lock", paid),
        tx("First source", lieA),
        tx("Second source", lieB),
      ],
      check: async (c) => {
        const [a, b, no, code] = await Promise.all([
          readTx(c.testnet, lieA),
          readTx(c.testnet, lieB),
          readTx(c.testnet, refused),
          errorCode(c.testnet, refused),
        ]);
        const yes = await askedFor(c, paid, present_lock.id, present_pool.id, token, loan.amount, results),
          lied = (t: Seen, feed: string) =>
            t.ok && t.fn === "stage" && t.contract === feed && t.args[0] === true && t.ledger < no.ledger;
        if (!yes || !isLoan(no, new_lock.id, token, loan.amount)) return other;
        return {
          pass:
            lied(a, feed_a.id) &&
            lied(b, feed_b.id) &&
            !no.ok &&
            (code === null || code === "8") &&
            String(yes.paid) === loan.amount &&
            a.ledger < yes.ledger &&
            b.ledger < yes.ledger,
          detail: `${Who} ${no.ok ? "let the loan through" : "failed the loan, so nothing moved"}, at ledger ${int(no.ledger)}. ${code ? `Error ${code}${code === "8" ? ", not covered at the worst of the last prices" : ""}.` : "The error number is no longer on the network. It is saved in our repository."} At the earlier lock, ledger ${int(yes.ledger)}, ${yes.paid ? `${tokens} left the pool` : "nothing left the pool"}. The sources were written at ledgers ${int(a.ledger)} and ${int(b.ledger)}.`,
        };
      },
    },
    {
      id: `${id}-loss`,
      part: "lock",
      short: `${Who}, our known loss: every price false, it paid`,
      title: `Our known loss: with every one of the last 20 prices false, ${who} paid out ${dollars}`,
      how: `Reads the loan and its result. That all 20 prices of both sources were false is in our record and is not checked here. "Confirmed" means that the loss happened as we say. ${NINE}`,
      links: [tx("The loss", loss)],
      check: async (c) => {
        const l = await askedFor(c, loss, new_lock.id, new_pool.id, token, loan.amount, results);
        return l
          ? {
              pass: l.value[0] === "Done" && String(l.paid) === loan.amount,
              detail: `${l.paid ? `${tokens} left the pool` : "Nothing left the pool"} through ${who} at ledger ${int(l.ledger)}.`,
            }
          : other;
      },
    },
  ];
}

/** Blend's request type 6 fills a liquidation auction. */
const FILL = 6;
/** Lock v3's reason for a price it refuses, as in contracts/firebreak-door/src/lib.rs. 2 is Abnormal. */
const ABNORMAL = 2;

/** The two fills at lock v3: through in an honest crash, refused at a pushed price. None without the record. */
function liquidationClaims(r: LiquidationRecord | null | undefined, results: Recorded["results"]): Claim[] {
  if (!r) return [];
  const { lock, collateral } = r.contracts;
  const tx = (label: string, id: string): Link => ({ label, href: explorer("testnet", "tx", id) });
  const fall = `${Math.round((1 - r.prices.low / r.prices.normal) * 100)}%`;
  /** The liquidator's one request through the lock: fill the whole auction of this borrower. */
  const fillOf = async (c: Ctx, id: string, liquidator: string, borrower: string) => {
    const t = await readTx(c.testnet, id),
      o = outcomeOf(t, results?.[id]),
      asked = t.args[3] as Asked[] | undefined;
    const same =
      t.contract === lock &&
      t.fn === "submit" &&
      t.args[0] === liquidator &&
      asked?.length === 1 &&
      asked[0].request_type === FILL &&
      asked[0].address === borrower &&
      String(asked[0].amount) === "100";
    return o && same ? { t, value: o.value as unknown[], moved: o.moved.length } : null;
  };
  const other = fail(
    "This transaction is not the fill we wrote down, or its result on the network is not our copy.",
  );
  return [
    {
      id: "v3-crash-fill",
      part: "lock",
      short: "Lock v3: a fill in an honest crash goes through",
      title: `Both test sources say the collateral fell ${fall}: a liquidator who keeps the debt fills, and lock v3 lets it through`,
      how: "Reads the fill and its result: one request through the lock, the whole auction of our borrower. That both sources said the same is in our record and is not checked here.",
      links: [tx("The fill", r.passed.tx.hash)],
      check: async (c) => {
        const f = await fillOf(c, r.passed.tx.hash, r.wallets.liquidator_crash, r.wallets.borrower_crash);
        if (!f) return other;
        return {
          pass: f.t.ok && f.value[0] === "Done",
          detail: `The transaction ${f.t.ok ? "worked" : "failed"} at ledger ${int(f.t.ledger)}, and the lock answered ${String(f.value[0])}.`,
        };
      },
    },
    {
      id: "v3-pushed-fill",
      part: "lock",
      short: "Lock v3: the same fill at a pushed price is refused",
      title: `One test source says the collateral fell ${fall} and the other contradicts it: lock v3 refuses the same kind of fill`,
      how: "Reads the fill and its result: one request through the lock, the whole auction of our borrower. That only one source said it is in our record and is not checked here.",
      links: [tx("The refusal", r.refused.tx.hash)],
      check: async (c) => {
        const f = await fillOf(c, r.refused.tx.hash, r.wallets.liquidator_pushed, r.wallets.borrower_pushed);
        if (!f) return other;
        const [answer, asset, why] = f.value;
        return {
          pass: f.t.ok && answer === "Refused" && asset === collateral && Number(why) === ABNORMAL && f.moved === 0,
          detail: `The transaction worked at ledger ${int(f.t.ledger)}, and the lock answered ${String(answer)}${answer === "Refused" ? `, because the price is ${Number(why) === ABNORMAL ? "abnormal" : `of kind ${String(why)}`}` : ""}. ${f.moved ? "Tokens moved." : "Nothing moved."}`,
        };
      },
    },
  ];
}

/** Loan requests that the big tests sent to both locks. The lines of eval/big-tests/results/contract.jsonl add up to it, and proof.test.ts checks that where the file exists. */
export const SIMULATED = {
  requests: 3_511_634,
  run: "https://github.com/Dakshhhhh-ops/firebreak/actions/runs/52303952605",
};

/** The earlier lock, on its recorded pair of test pools. None if the record or one of the transactions is missing. */
function lockClaims(r: LockRecord | null | undefined, results: Recorded["results"]): Claim[] {
  const run = asDoor(r)?.run,
    both = ["The bad price stays", "Both sources are wrong"].map(
      (s) => r?.story?.steps.find((x) => x.step.startsWith(s))?.tx.hash,
    );
  if (!r || !run?.loss || !both[0] || !both[1]) return [];
  const { feed_a, feed_b, open_pool, door_pool, engine, door } = r.contracts,
    big = r.loans.length - 1,
    loan = r.loans[big],
    token = r.contracts[loan.token].id;
  const tx = (label: string, id: string): Link => ({ label, href: explorer("testnet", "tx", id) }),
    at = (label: string, id: string): Link => ({ label, href: explorer("testnet", "contract", id) });
  const open = run.loans[big].open.tx.hash,
    refused = run.loans[big].door.tx.hash,
    loss = run.loss.tx.hash,
    jump = run.jump.tx.hash;
  const ask = (c: Ctx, id: string, on: string, pool: string) => askedFor(c, id, on, pool, token, loan.amount, results);
  const staged = async (c: Ctx, id: string, feed: string) => {
    const t = await readTx(c.testnet, id);
    return { ledger: t.ledger, bad: t.args[0] === true, ok: t.ok && t.fn === "stage" && t.contract === feed };
  };
  const other = fail(
      "One of these transactions is not the one we wrote down, or its result on the network is not our copy.",
    ),
    tokens = `${int(Number(loan.amount) / 1e7)} test tokens`;
  return [
    {
      id: "lock-code",
      part: "lock",
      short: "Earlier lock: runs our published code",
      title: "The earlier lock on testnet runs the code in our repository",
      how: "Downloads the contract's own code, hashes it here and compares it with deployments/testnet-door.json. Then checks that it was created directly from that code, for the right owner and pool.",
      links: [
        at("The lock", door.id),
        {
          label: "Published hash",
          href: "https://github.com/Dakshhhhh-ops/firebreak/blob/main/deployments/testnet-door.json",
        },
      ],
      check: async (c) =>
        (await wrongCode(c.testnet, "lock", door, [r.accounts.dao, door_pool.id, engine.id])) ??
        pass(`It owns this code and was created directly from it: ${String(door.wasm_sha256).slice(0, 12)}….`),
    },
    {
      id: "lock-closed",
      part: "lock",
      short: "Earlier lock: its pool is closed to loans that go past it",
      title: "The earlier lock is in charge of its test pool now, and the pool is closed to loans that go past it",
      how: "Asks the pool who its admin is, and how much a borrower's position has to be worth. While the lock is closed that is the largest number a contract can store, so the pool refuses every loan that doesn't come through the lock.",
      links: [at("The pool", door_pool.id), at("The lock", door.id)],
      check: async (c) => {
        const [admin, config] = [
          await c.testnet.call(door_pool.id, "get_admin"),
          await c.testnet.call(door_pool.id, "get_config"),
        ];
        if (!admin.ok || !config.ok) throw new Error("The pool did not answer.");
        const mine = admin.value === door.id,
          closed = (config.value as { min_collateral: bigint }).min_collateral === CLOSED;
        return {
          pass: mine && closed,
          detail: `Admin: ${mine ? "the lock" : String(admin.value).slice(0, 5) + "…"}. ${closed ? "To borrow past it, a position would have to be worth the largest number there is" : "The pool lends past it: the minimum is not at the largest number"}.`,
        };
      },
    },
    {
      id: "lock-refused",
      part: "lock",
      short: "Earlier lock: refused what a pool without it paid",
      title: `At the same false price, a loan of ${usd(loan.usd)} was paid without the lock and refused with the earlier lock`,
      how: "Reads the false price, the two equal requests and their results, and checks that both pools ask the same price source. The dollars count test tokens at normal prices. That nobody changed the price between the two loans is in our record and is not checked here.",
      links: [tx("Paid without it", open), tx("Refused with it", refused), tx("The false price", jump)],
      check: async (c) => {
        const p = await staged(c, jump, feed_a.id),
          a = await ask(c, open, open_pool.id, open_pool.id),
          b = await ask(c, refused, door.id, door_pool.id);
        if (!a || !b) return other;
        const configs = [
          await c.testnet.call(open_pool.id, "get_config"),
          await c.testnet.call(door_pool.id, "get_config"),
        ];
        if (!configs.every((x) => x.ok)) throw new Error("One of the pools did not answer.");
        const same = configs.every((x) => x.ok && (x.value as { oracle: string }).oracle === feed_a.id),
          no = b.value[0] === "Refused" && b.value[2] === 2;
        return {
          pass:
            same &&
            p.ok &&
            p.bad &&
            p.ledger < a.ledger &&
            a.ledger < b.ledger &&
            String(a.paid) === loan.amount &&
            no &&
            !b.moved,
          detail: `Without the lock, ledger ${int(a.ledger)}: ${a.paid ? `${tokens} left the pool` : "nothing left the pool"}. With it, ledger ${int(b.ledger)}: ${no ? "refused, because the price is abnormal" : "not refused for its price"}, and ${b.moved ? "tokens moved" : "nothing moved"}. The false price came at ledger ${int(p.ledger)}.${same ? "" : " The two pools ask different price sources."}`,
        };
      },
    },
    {
      id: "lock-loss",
      part: "lock",
      short: "Earlier lock, our known loss: both sources false, it paid",
      title: `Our known loss: with both price sources false, the earlier lock paid out ${usd(loan.usd)}`,
      how: 'Reads the loan, its result, and the calls that wrote prices into both sources before it. That those prices were false is in our record and is not checked here. "Confirmed" means that the loss happened as we say.',
      links: [tx("The loss", loss), tx("First source", both[0]), tx("Second source", both[1])],
      check: async (c) => {
        const a = await staged(c, both[0]!, feed_a.id),
          b = await staged(c, both[1]!, feed_b.id),
          l = await ask(c, loss, door.id, door_pool.id);
        if (!l || !a.ok || !b.ok) return other;
        return {
          pass: a.ledger < l.ledger && b.ledger < l.ledger && l.value[0] === "Done" && String(l.paid) === loan.amount,
          detail: `${l.paid ? `${tokens} left the pool` : "Nothing left the pool"} through the lock at ledger ${int(l.ledger)}. The two sources were written at ledgers ${int(a.ledger)} and ${int(b.ledger)}.`,
        };
      },
    },
  ];
}

export function claims({ deployment: d, census, replay, lock, worst, v3, liquidation, results }: Recorded): Claim[] {
  // Several claims are about one read of the same pool.
  let read: Promise<PoolRow> | undefined;
  const fixed = (c: Ctx) =>
    (read ??= checkPool(c.mainnet, FIXED, [])
      .then((r) => {
        if (!r.found) throw new Error("The pool could not be read.");
        return r.row;
      })
      .catch((e) => {
        read = undefined;
        throw e;
      }));
  const then = census?.pools.find((p) => p.id === FIXED)?.money;
  const tx = (label: string, hash: string, net: "public" | "testnet" = "testnet"): Link => ({
    label,
    href: explorer(net, "tx", hash),
  });
  const at = (label: string, id: string, net: "public" | "testnet" = "testnet"): Link => ({
    label,
    href: explorer(net, id.startsWith("C") ? "contract" : "account", id),
  });
  const out = [
    ...newLockClaims(v3, results, { id: "v3", who: "lock v3", file: "deployments/testnet-lock-v3.json" }),
    ...liquidationClaims(liquidation, results),
    ...newLockClaims(worst, results, {
      id: "new",
      who: "the 28 December lock",
      file: "deployments/testnet-worst-price.json",
    }),
    ...lockClaims(lock, results),
  ];

  if (then)
    out.push(
      {
        id: "size",
        part: "mainnet",
        short: "What the largest working pool holds",
        title: `The largest working Blend pool, FixedV2.1, has borrowing on and about ${usdShort(then.supplied_usd)} supplied`,
        how: `Reads the pool now. Passes if borrowing is on and the amount is within 20% of what we wrote down at ledger ${int(then.ledger)}. "Largest" is from our census and is not checked here.`,
        links: [at("The pool", FIXED, "public")],
        check: async (c) => {
          const p = await fixed(c);
          if (!p.money || p.status === null) throw new Error(p.errors[0] ?? "The amounts could not be read.");
          const text = `${usdShort(p.money.supplied_usd)} supplied and ${usdShort(p.money.borrowed_usd)} borrowed at ledger ${int(p.money.ledger)}. Borrowing is ${p.status <= 1 ? "on" : "off"}.`;
          return { pass: p.status <= 1 && Math.abs(p.money.supplied_usd / then.supplied_usd - 1) <= 0.2, detail: text };
        },
      },
      {
        id: "route",
        part: "mainnet",
        short: "4 of 7 owner signatures could install Firebreak",
        title: "4 of its owners' 7 signatures could install Firebreak",
        how: "Reads the pool's admin contract, the hash of its code, who owns it, and that account's keys. It shows what is possible, not that the owners want it.",
        links: [
          at("The admin contract", "CDGQFAOSQXRZEEVAXL4CIWNJZJINYOHYRGFRUCWSNIMW2LBOVLUC3CPK", "public"),
          at("Its owner", "GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4", "public"),
        ],
        check: async (c) => {
          const p = await fixed(c),
            a = p.contract?.owner_control?.account,
            n = a && signersNeeded(a);
          if (p.install_route === "unclear") throw new Error(p.can_install_reason);
          return {
            pass: p.install_route === "status-admin-ownership" && n?.needed === 4 && n.signers === 7,
            detail: n
              ? `${n.needed} signatures from ${n.signers} keys, through the ownership of the admin contract.`
              : p.can_install_reason,
          };
        },
      },
    );

  out.push(
    {
      id: "byhand",
      part: "mainnet",
      short: "Its owners set its status by hand twice",
      title: "Its owners set the pool's status by hand twice in November 2026",
      how: "Reads both transactions, checks what they call, and checks each signature against the owner account's keys.",
      links: OWNER_RECORD.calls.map((x) => tx(dateTime(Date.parse(x.at) / 1000), x.hash, "public")),
      check: async (c) => {
        const said: string[] = [];
        for (const x of OWNER_RECORD.calls) {
          const t = await readTx(c.mainnet, x.hash),
            { keys } = await keysOf(c.mainnet, t.source),
            n = t.envelopeSigners(keys).length;
          said.push(`${dateTime(Date.parse(t.at) / 1000)}: ${t.fn}(${t.args[1]}), ${n} valid signatures`);
          if (!t.ok || t.fn !== "set_status" || t.args[0] !== FIXED || t.args[1] !== 0 || n !== 4)
            return fail(said.join(". "));
        }
        return pass(
          `${said.join(". ")}. Status 0 is Active, which allows borrowing. Why they did it is not in the record. By our history of the pool, Blend's own rule had stopped new loans hours before each call. This check doesn't look at that.`,
        );
      },
    },
    {
      id: "oracle",
      part: "mainnet",
      short: "A pool's price source can't be changed",
      title: "A Blend pool's price source can't be changed after it is created",
      how: "Downloads the code of FixedV2.1, hashes it here, and lists what each function takes. That update_pool leaves the price source alone inside is from Blend's source code, which this check can't run.",
      links: [
        at("The pool", FIXED, "public"),
        {
          label: "Blend's source",
          href: "https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/config.rs",
        },
      ],
      check: async (c) => {
        const { sha, bytes } = await codeOf(c.mainnet, FIXED);
        const funcs = contract.Spec.fromWasm(bytes as Buffer)
          .funcs()
          .map((f) => ({ name: String(f.name), takes: f.inputs.map((i) => String(i.name)) }));
        const setters = funcs
          .filter((f) => /oracle/i.test(f.name) || f.takes.some((i) => /oracle/i.test(i)))
          .map((f) => f.name);
        const upgrades = WebAssembly.Module.imports(await WebAssembly.compile(bytes)).some(
          (x) => x.module === "l" && ["6", "j"].includes(x.name),
        );
        const update = funcs.find((f) => f.name === "update_pool")?.takes.join(", ");
        return {
          pass: sha === BLEND_POOL_WASM && setters.join() === "__constructor" && !upgrades,
          detail: `Of ${funcs.length} functions only ${setters.join(", ") || "none"} takes a price source. update_pool takes ${update}. The code ${upgrades ? "can" : "can't"} replace itself. SHA-256 ${sha.slice(0, 12)}….`,
        };
      },
    },
  );

  if (replay) {
    const loans = borrowsOf(replay);
    out.push({
      id: "february",
      part: "mainnet",
      short: "Three loans took millions from YieldBlox",
      title: `On 22 February 2026 three loans took about ${usdShort(replay.borrowed_usd_without_firebreak)} from the YieldBlox pool`,
      how: "Reads the three transactions and the amounts that left the pool. The dollar value uses the pool's prices of that night and is ours.",
      links: loans.map((l, i) => tx(`Loan ${i + 1}`, l.tx, "public")),
      check: async (c) => {
        const said: string[] = [];
        for (const l of loans) {
          const { status, body } = (await c.mainnet.t.getJson(
            `${c.mainnet.horizonUrl}/transactions/${l.tx}/operations`,
          )) as {
            status: number;
            body: {
              _embedded: {
                records: {
                  transaction_successful: boolean;
                  asset_balance_changes?: { from?: string; amount: string; asset_code?: string }[];
                }[];
              };
            };
          };
          if (status !== 200) throw new Error("Horizon did not return the transaction.");
          const left = body._embedded.records
            .filter((r) => r.transaction_successful)
            .flatMap((r) => r.asset_balance_changes ?? [])
            .filter((b) => b.from === KNOWN_V2_POOLS.YieldBloxV2 && (b.asset_code ?? "XLM") === l.asset);
          const sum = left.reduce((n, b) => n + Number(b.amount), 0);
          said.push(`${int(sum)} ${l.asset}`);
          if (Math.abs(sum - l.amount) > 0.01)
            return fail(`${said.join(", ")} left the pool. We wrote ${int(l.amount)} ${l.asset}.`);
        }
        return pass(`${said.join(", ")} left the pool.`);
      },
    });
  }

  const s = d?.status_admin;
  if (!d || !s) return out;
  const { multisig, contracts: k } = s;
  const main = d.scenario?.steps ?? [];
  const find = (steps: { step: string; tx: Tx }[], re: RegExp) => steps.find((x) => re.test(x.step))?.tx.hash;
  /** Adds a claim only if every transaction it needs is in the record. */
  const needs = <K extends string>(ids: { [P in K]: string | undefined }, make: (h: { [P in K]: string }) => Claim) => {
    if (Object.values(ids).every(Boolean)) out.push(make(ids as { [P in K]: string }));
  };
  const h = {
    freeze: find(s.steps, /^Trigger in Active mode/),
    loan: find(s.steps, /^Borrow of 50,000/),
    withdraw: find(s.steps, /^Supplier withdraws/),
    repay: find(s.steps, /^Borrower repays/),
    recover: find(s.steps, /^Recovery, sent by an outsider/),
    three: find(s.steps, /^Hand-over with three/),
    four: find(s.steps, /^Multisig offers the status-admin/),
    back: find(s.steps, /^Multisig accepts it$/),
  };

  out.push(
    {
      id: "code",
      part: "testnet",
      short: "The stop runs our published code",
      title: "The emergency stop on testnet runs the code in our repository",
      how: "For both emergency stops and their policy engines: downloads the contract's own code, hashes it here and compares it with deployments/testnet.json. Fails if a contract borrows its code. Then checks that each one was created directly from that code, with the right owner, so nobody could hide anything in it first.",
      links: [
        at("Emergency stop", k.guardian.id),
        at("Policy engine", k.policy_engine.id),
        {
          label: "Published hashes",
          href: "https://github.com/Dakshhhhh-ops/firebreak/blob/main/deployments/testnet.json",
        },
      ],
      check: async (c) => {
        const dao = d.accounts.dao;
        for (const [name, x, args] of [
          ["emergency stop", d.contracts.guardian, [dao, null]],
          ["engine", d.contracts.policy_engine, [dao, d.contracts.guardian.id]],
          ["emergency stop", k.guardian, [multisig.account, null]],
          ["engine", k.policy_engine, [multisig.account, k.guardian.id]],
        ] as const) {
          const wrong = await wrongCode(c.testnet, name, x, args);
          if (wrong) return wrong;
        }
        return pass(
          `All four own this code and were created directly from it: emergency stop ${String(k.guardian.wasm_sha256).slice(0, 12)}…, engine ${String(k.policy_engine.wasm_sha256).slice(0, 12)}….`,
        );
      },
    },
    {
      id: "same",
      part: "testnet",
      short: "Our test pool runs the same code as a real one",
      title: "Our test pool and its admin contract run the same code as FixedV2.1 and its admin contract",
      how: "Reads each contract's own entry on both networks and compares the code hashes. Fails if one of them borrows its code.",
      links: [
        at("Test pool", k.pool.id),
        at("Test admin contract", k.status_admin.id),
        at("FixedV2.1", FIXED, "public"),
      ],
      check: async (c) => {
        const [a, b, x, y] = await Promise.all([
          c.testnet.instance(k.pool.id),
          c.mainnet.instance(s.copies.pool),
          c.testnet.instance(k.status_admin.id),
          c.mainnet.instance(s.copies.status_admin),
        ]);
        if ([a, b, x, y].some((i) => i?.borrowed)) return fail("One of them runs code borrowed from another contract.");
        if (![a, b, x, y].every((i) => i?.wasm)) throw new Error("One of the contracts could not be read.");
        return {
          pass: a!.wasm === b!.wasm && x!.wasm === y!.wasm,
          detail: `Pool ${a!.wasm!.slice(0, 12)}… and ${b!.wasm!.slice(0, 12)}…. Admin contract ${x!.wasm!.slice(0, 12)}… and ${y!.wasm!.slice(0, 12)}…. The money, the prices and the owners' keys on testnet are ours.`,
        };
      },
    },
  );
  needs({ calm: find(main, /^Trigger at a normal price/) }, (x) => ({
    id: "calm",
    part: "testnet",
    short: "At a normal price, the stop was refused",
    title: "At a normal price, pulling the emergency stop was refused",
    how: "Reads the transaction: someone called trigger, and it failed.",
    links: [tx("The refused call", x.calm)],
    check: async (c) => {
      const t = await readTx(c.testnet, x.calm),
        code = await errorCode(c.testnet, x.calm);
      return {
        pass:
          !t.ok && t.fn === "trigger" && t.contract === d.contracts.policy_engine.id && (code === null || code === "3"),
        detail: `${t.fn} ${t.ok ? "went through" : "was refused"} at ledger ${int(t.ledger)}. ${code ? `Error ${code}, NotTripped.` : "The error number is no longer on the network. It is saved in our repository."}`,
      };
    },
  }));
  needs({ freeze: h.freeze }, (x) => ({
    id: "outsider",
    part: "testnet",
    short: "Somebody who isn't an owner stopped the pool",
    title: "Someone who is not an owner stopped the pool",
    how: "Reads the transaction and checks that neither the owner account nor any of its 7 keys sent or signed it. That the price was bad at that moment is in our record and is not checked here.",
    links: [tx("The stop", x.freeze)],
    check: async (c) => {
      const t = await readTx(c.testnet, x.freeze),
        { keys } = await keysOf(c.testnet, multisig.account),
        owners = [...t.envelopeSigners(keys), ...t.authSigners(keys)];
      return {
        pass:
          t.ok &&
          t.fn === "trigger" &&
          t.contract === k.policy_engine.id &&
          t.args[0] === k.pool.id &&
          t.source !== multisig.account &&
          !keys.includes(t.source) &&
          !owners.length,
        detail: `${t.fn} ${t.ok ? "went through" : "failed"} at ledger ${int(t.ledger)}, sent by ${t.source.slice(0, 5)}…, with ${owners.length || "no"} owner signatures.`,
      };
    },
  }));
  needs({ freeze: h.freeze, loan: h.loan, recover: h.recover }, (x) => ({
    id: "loan",
    part: "testnet",
    short: "While stopped, a new loan was refused",
    title: "While the pool was stopped, a new loan was refused",
    how: "Reads the loan request and checks that it failed between the stop and the reopening.",
    links: [tx("The refused loan", x.loan), tx("The stop", x.freeze)],
    check: async (c) => {
      const [a, t, b, code] = await Promise.all([
        readTx(c.testnet, x.freeze),
        readTx(c.testnet, x.loan),
        readTx(c.testnet, x.recover),
        errorCode(c.testnet, x.loan),
      ]);
      const borrows = (t.args[3] as { request_type: number }[] | undefined)?.some((r) => r.request_type === 4);
      return {
        pass:
          !t.ok &&
          t.fn === "submit" &&
          t.contract === k.pool.id &&
          !!borrows &&
          a.ok &&
          a.ledger < t.ledger &&
          t.ledger < b.ledger &&
          (code === null || code === "1206"),
        detail: `The loan ${t.ok ? "went through" : "was refused"} at ledger ${int(t.ledger)}. The stop was at ${int(a.ledger)}, the reopening at ${int(b.ledger)}. ${code ? `Error ${code}, Blend's "invalid pool status".` : "The error number is no longer on the network. It is saved in our repository."}`,
      };
    },
  }));
  needs({ freeze: h.freeze, withdraw: h.withdraw, repay: h.repay, recover: h.recover }, (x) => ({
    id: "exit",
    part: "testnet",
    short: "While stopped, people could still leave",
    title: "While it was stopped, people could still withdraw and repay",
    how: "Reads both transactions and checks that they went through between the stop and the reopening.",
    links: [tx("Withdrawal", x.withdraw), tx("Repayment", x.repay)],
    check: async (c) => {
      const [a, w, r, b] = await Promise.all(
        [x.freeze, x.withdraw, x.repay, x.recover].map((id) => readTx(c.testnet, id)),
      );
      // Blend's request types: 1 withdraw, 5 repay.
      const did = (t: Seen, type: number) =>
        t.ok &&
        t.contract === k.pool.id &&
        a.ledger < t.ledger &&
        t.ledger < b.ledger &&
        (t.args[3] as { request_type: number }[] | undefined)?.some((q) => q.request_type === type);
      return {
        pass: !!did(w, 1) && !!did(r, 5),
        detail: `Withdrawal at ledger ${int(w.ledger)}: ${w.ok ? "went through" : "failed"}. Repayment at ${int(r.ledger)}: ${r.ok ? "went through" : "failed"}. The pool was stopped from ${int(a.ledger)} to ${int(b.ledger)}.`,
      };
    },
  }));
  needs({ three: h.three, four: h.four }, (x) => ({
    id: "signatures",
    part: "testnet",
    short: "Three owner signatures fail, four work",
    title: "Three owner signatures can't hand over control. Four can",
    how: "Reads the same hand-over sent twice and counts the owner signatures in each one that are really valid.",
    links: [tx("With three, refused", x.three), tx("With four, accepted", x.four)],
    check: async (c) => {
      const { keys, needed } = await keysOf(c.testnet, multisig.account),
        a = await readTx(c.testnet, x.three),
        b = await readTx(c.testnet, x.four);
      const n = (t: Seen) =>
        new Set([...t.authSigners(keys), ...(t.source === multisig.account ? t.envelopeSigners(keys) : [])]).size;
      const same = [a, b].every(
        (t) => t.fn === "transfer_ownership" && t.contract === k.status_admin.id && t.args[0] === k.guardian.id,
      );
      return {
        pass: same && !a.ok && n(a) === 3 && b.ok && n(b) === 4 && needed === 4 && keys.length === 7,
        detail: `${n(a)} valid signatures: ${a.ok ? "accepted" : "refused"}. ${n(b)} valid signatures: ${b.ok ? "accepted" : "refused"}. The account needs ${needed} of ${keys.length}.`,
      };
    },
  }));
  needs({ back: h.back }, (x) => ({
    id: "back",
    part: "testnet",
    short: "The owners took control back",
    title: "The owners took control back, and have it now",
    how: "Reads the transaction, then asks the admin contract who owns it at this moment.",
    links: [tx("Taking it back", x.back), at("The admin contract", k.status_admin.id)],
    check: async (c) => {
      const t = await readTx(c.testnet, x.back),
        now = await c.testnet.call(k.status_admin.id, "get_owner");
      if (!now.ok) throw new Error("The admin contract did not answer.");
      return {
        pass: t.ok && t.fn === "accept_ownership" && t.contract === k.status_admin.id && now.value === multisig.account,
        detail: `${t.fn} ${t.ok ? "went through" : "failed"} at ledger ${int(t.ledger)}. Owner now: ${now.value === multisig.account ? "the 4-of-7 account" : String(now.value).slice(0, 5) + "…"}.`,
      };
    },
  }));
  return out;
}
