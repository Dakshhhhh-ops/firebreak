// Our main claims, each with a check that runs in the visitor's browser. Transactions come from Horizon, which keeps them; the RPC keeps about a week.
// A check answers pass or fail. It throws when it could not look, and the page then says "couldn't check", never "passed".
import { Address, buildAuthorizationEntryPreimage, contract, hash, Keypair, Networks, scValToNative, StrKey, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { Chain, MAINNET_RPC_BACKUP } from "../../../census/src/chain";
import { BLEND_POOL_WASM } from "../../../census/src/lock";
import { checkPool, KNOWN_V2_POOLS, type PoolRow } from "../../../census/src/pool";
import { signersNeeded } from "../../../census/src/signers";
import { liveTransport, type Transport } from "../../../census/src/transport";
import type { Census, Deployment, Replay, Tx } from "./data";
import { dateTime, int, usdShort } from "./format";
import { OWNER_RECORD } from "./owner-record";
import { borrowsOf } from "./replay";

export interface Finding { pass: boolean; detail: string }
export interface Link { label: string; href: string }
export interface Claim { id: string; net: "mainnet" | "testnet"; title: string; how: string; links: Link[]; check: (c: Ctx) => Promise<Finding> }
export interface Ctx { mainnet: Chain; testnet: Chain }
export interface Recorded { deployment: Deployment | null; census: Census | null; replay: Replay | null }

const TRIES = 4;
export const testnetChain = (t: Transport = liveTransport({}, TRIES)) => new Chain(t, "https://soroban-testnet.stellar.org", "https://horizon-testnet.stellar.org", Networks.TESTNET);
export const liveCtx = (main: Transport = liveTransport({}, TRIES, MAINNET_RPC_BACKUP), test: Transport = liveTransport({}, TRIES)): Ctx => ({
  mainnet: new Chain(main), testnet: testnetChain(test),
});

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const explorer = (net: "public" | "testnet", kind: "tx" | "contract" | "account", id: string) => `https://stellar.expert/explorer/${net}/${kind}/${id}`;
const FIXED = KNOWN_V2_POOLS["FixedV2.1"];
const fail = (detail: string): Finding => ({ pass: false, detail });
const pass = (detail: string): Finding => ({ pass: true, detail });

interface HorizonTx { hash: string; successful: boolean; ledger: number; created_at: string; source_account: string; envelope_xdr: string; signatures: string[] }
export interface Seen { ok: boolean; ledger: number; at: string; source: string; contract: string; fn: string; args: unknown[]; envelopeSigners: (keys: string[]) => string[]; authSigners: (keys: string[]) => string[] }

async function fetchTx(c: Chain, id: string) {
  const { status, body } = (await c.t.getJson(`${c.horizonUrl}/transactions/${id}`)) as { status: number; body: HorizonTx };
  if (status !== 200) throw new Error("The network no longer has this transaction. Test networks are wiped from time to time.");
  const tx = TransactionBuilder.fromXDR(body.envelope_xdr, c.passphrase), digest = tx.hash();
  if (toHex(digest) !== id) throw new Error("The answer is about another transaction.");
  return { tx, body, digest };
}

/**
 * The contract a transaction created, from which code and with which arguments. A contract can show the right hash today and still hold data that
 * other code put there first. One created directly from the published code can't: see "Planted storage" in docs/handoff/contracts.md.
 */
export async function readCreation(c: Chain, id: string): Promise<{ ok: boolean; contract: string; wasm: string | null; args: unknown[] }> {
  const { tx, body } = await fetchTx(c, id), op = tx.operations[0];
  const f = tx.operations.length === 1 && op.type === "invokeHostFunction" ? op.func : null;
  if (f?.type !== "hostFunctionTypeCreateContractV2") throw new Error("This transaction did not create a contract directly.");
  const made = f.createContractV2;
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({ networkId: hash(c.passphrase), contractIdPreimage: made.contractIdPreimage }));
  return {
    ok: body.successful, contract: StrKey.encodeContract(hash(preimage.toXDR())), args: made.constructorArgs.map(scValToNative),
    wasm: made.executable.type === "contractExecutableWasm" ? toHex(made.executable.wasmHash.value) : null,
  };
}

/** One contract call from Horizon, read out of its signed envelope rather than taken from our own notes. */
export async function readTx(c: Chain, id: string): Promise<Seen> {
  const { tx, body, digest } = await fetchTx(c, id);
  const op = tx.operations[0];
  if (op?.type !== "invokeHostFunction" || op.func.type !== "hostFunctionTypeInvokeContract") throw new Error("This transaction is not a contract call.");
  const call = op.func.invokeContract;
  const valid = (keys: string[], signed: Uint8Array, signatures: Uint8Array[]) => keys.filter((k) => signatures.some((s) => Keypair.fromPublicKey(k).verify(signed as Buffer, s as Buffer)));
  return {
    ok: body.successful, ledger: body.ledger, at: body.created_at, source: body.source_account,
    contract: Address.fromScAddress(call.contractAddress).toString(), fn: String(call.functionName), args: call.args.map(scValToNative),
    envelopeSigners: (keys) => valid(keys, digest, body.signatures.map((s) => Uint8Array.from(atob(s), (x) => x.charCodeAt(0)))),
    authSigners: (keys) => [...new Set((op.auth ?? []).flatMap((a) => {
      const cred = (a.credentials as unknown as { address?: Cred; addressV2?: Cred }), who = cred.address ?? cred.addressV2;
      if (!who) return [];
      const payload = hash(buildAuthorizationEntryPreimage(a, who.signatureExpirationLedger, c.passphrase).toXDR());
      return valid(keys, payload, ((scValToNative(who.signature) ?? []) as { signature: Uint8Array }[]).map((s) => s.signature));
    }))],
  };
}
interface Cred { signatureExpirationLedger: number; signature: xdr.ScVal }

/** Runs code that another contract's entry names. That one can be swapped, so a claim about its hash fails. */
export class Borrowed extends Error {}

/** The code a contract owns, downloaded and hashed here. The hash comes from the contract's own entry, never through a borrowed one. */
async function codeOf(c: Chain, id: string) {
  const inst = await c.instance(id);
  if (inst?.borrowed) throw new Borrowed(`${id.slice(0, 5)}… runs code borrowed from another contract.`);
  if (!inst?.wasm) throw new Error(`The network has no contract ${id.slice(0, 5)}… any more.`);
  const key = [0, 0, 0, 7, ...inst.wasm.match(/../g)!.map((b) => parseInt(b, 16))];
  const r = (await c.t.rpc(c.rpcUrl, "getLedgerEntries", { keys: [btoa(String.fromCharCode(...key))] })) as { entries?: { xdr: string }[] };
  const entry = r.entries?.[0] && (xdr.LedgerEntryData.fromXDR(r.entries[0].xdr, "base64") as unknown as { contractCode?: { code: Uint8Array } }).contractCode;
  if (!entry) throw new Error("The network did not return the contract's code.");
  const bytes = new Uint8Array(entry.code), sha = toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  return { sha, bytes };
}

const keysOf = async (c: Chain, account: string) => {
  const a = await c.account(account);
  if (!a) throw new Error("The account could not be read.");
  return { keys: a.signers.filter((s) => s.weight > 0).map((s) => s.key), needed: a.thresholds.med_threshold };
};

/** The number of the contract error, while the RPC still has the transaction. */
async function errorCode(c: Chain, id: string): Promise<string | null> {
  try {
    const r = (await c.t.rpc(c.rpcUrl, "getTransaction", { hash: id })) as { diagnosticEventsXdr?: string[] };
    return JSON.stringify(r.diagnosticEventsXdr?.map((e) => xdr.DiagnosticEvent.fromXDR(e, "base64").toJson()) ?? "").match(/"contract":(\d+)/)?.[1] ?? null;
  } catch {
    return null;
  }
}

export function claims({ deployment: d, census, replay }: Recorded): Claim[] {
  // Several claims are about one read of the same pool.
  let read: Promise<PoolRow> | undefined;
  const fixed = (c: Ctx) => (read ??= checkPool(c.mainnet, FIXED, []).then((r) => {
    if (!r.found) throw new Error("The pool could not be read.");
    return r.row;
  }).catch((e) => { read = undefined; throw e; }));
  const then = census?.pools.find((p) => p.id === FIXED)?.money;
  const tx = (label: string, hash: string, net: "public" | "testnet" = "testnet"): Link => ({ label, href: explorer(net, "tx", hash) });
  const at = (label: string, id: string, net: "public" | "testnet" = "testnet"): Link => ({ label, href: explorer(net, id.startsWith("C") ? "contract" : "account", id) });
  const out: Claim[] = [];

  if (then) out.push({
    id: "size", net: "mainnet", title: `The largest working Blend pool, FixedV2.1, has borrowing on and about ${usdShort(then.supplied_usd)} supplied`,
    how: `Reads the pool now. Passes if borrowing is on and the amount is within 20% of what we wrote down at ledger ${int(then.ledger)}. "Largest" is from our census and is not checked here.`,
    links: [at("The pool", FIXED, "public")],
    check: async (c) => {
      const p = await fixed(c);
      if (!p.money || p.status === null) throw new Error(p.errors[0] ?? "The amounts could not be read.");
      const text = `${usdShort(p.money.supplied_usd)} supplied and ${usdShort(p.money.borrowed_usd)} borrowed at ledger ${int(p.money.ledger)}. Borrowing is ${p.status <= 1 ? "on" : "off"}.`;
      return { pass: p.status <= 1 && Math.abs(p.money.supplied_usd / then.supplied_usd - 1) <= 0.2, detail: text };
    },
  }, {
    id: "route", net: "mainnet", title: "4 of its owners' 7 signatures could install Firebreak",
    how: "Reads the pool's admin contract, the hash of its code, who owns it, and that account's keys. It shows what is possible, not that the owners want it.",
    links: [at("The admin contract", "CDGQFAOSQXRZEEVAXL4CIWNJZJINYOHYRGFRUCWSNIMW2LBOVLUC3CPK", "public"), at("Its owner", "GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4", "public")],
    check: async (c) => {
      const p = await fixed(c), a = p.contract?.owner_control?.account, n = a && signersNeeded(a);
      if (p.install_route === "unclear") throw new Error(p.can_install_reason);
      return { pass: p.install_route === "status-admin-ownership" && n?.needed === 4 && n.signers === 7, detail: n ? `${n.needed} signatures from ${n.signers} keys, through the ownership of the admin contract.` : p.can_install_reason };
    },
  });

  out.push({
    id: "byhand", net: "mainnet", title: "Its owners set the pool's status by hand twice in November 2026",
    how: "Reads both transactions, checks what they call, and checks each signature against the owner account's keys.",
    links: OWNER_RECORD.calls.map((x) => tx(dateTime(Date.parse(x.at) / 1000), x.hash, "public")),
    check: async (c) => {
      const said: string[] = [];
      for (const x of OWNER_RECORD.calls) {
        const t = await readTx(c.mainnet, x.hash), { keys } = await keysOf(c.mainnet, t.source), n = t.envelopeSigners(keys).length;
        said.push(`${dateTime(Date.parse(t.at) / 1000)}: ${t.fn}(${t.args[1]}), ${n} valid signatures`);
        if (!t.ok || t.fn !== "set_status" || t.args[0] !== FIXED || t.args[1] !== 0 || n !== 4) return fail(said.join(". "));
      }
      return pass(`${said.join(". ")}. Status 0 is Active, which allows borrowing. Why they did it is not in the record. By our history of the pool, Blend's own rule had stopped new loans hours before each call. This check doesn't look at that.`);
    },
  }, {
    id: "oracle", net: "mainnet", title: "A Blend pool's price source can't be changed after it is created",
    how: "Downloads the code of FixedV2.1, hashes it here, and lists what each function takes. That update_pool leaves the price source alone inside is from Blend's source code, which this check can't run.",
    links: [at("The pool", FIXED, "public"), { label: "Blend's source", href: "https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/config.rs" }],
    check: async (c) => {
      const { sha, bytes } = await codeOf(c.mainnet, FIXED);
      const funcs = contract.Spec.fromWasm(bytes as Buffer).funcs().map((f) => ({ name: String(f.name), takes: f.inputs.map((i) => String(i.name)) }));
      const setters = funcs.filter((f) => /oracle/i.test(f.name) || f.takes.some((i) => /oracle/i.test(i))).map((f) => f.name);
      const upgrades = WebAssembly.Module.imports(await WebAssembly.compile(bytes)).some((x) => x.module === "l" && ["6", "j"].includes(x.name));
      const update = funcs.find((f) => f.name === "update_pool")?.takes.join(", ");
      return { pass: sha === BLEND_POOL_WASM && setters.join() === "__constructor" && !upgrades, detail: `Of ${funcs.length} functions only ${setters.join(", ") || "none"} takes a price source. update_pool takes ${update}. The code ${upgrades ? "can" : "can't"} replace itself. SHA-256 ${sha.slice(0, 12)}….` };
    },
  });

  if (replay) {
    const loans = borrowsOf(replay);
    out.push({
      id: "february", net: "mainnet", title: `On 22 February 2026 three loans took about ${usdShort(replay.borrowed_usd_without_firebreak)} from the YieldBlox pool`,
      how: "Reads the three transactions and the amounts that left the pool. The dollar value uses the pool's prices of that night and is ours.",
      links: loans.map((l, i) => tx(`Loan ${i + 1}`, l.tx, "public")),
      check: async (c) => {
        const said: string[] = [];
        for (const l of loans) {
          const { status, body } = (await c.mainnet.t.getJson(`${c.mainnet.horizonUrl}/transactions/${l.tx}/operations`)) as { status: number; body: { _embedded: { records: { transaction_successful: boolean; asset_balance_changes?: { from?: string; amount: string; asset_code?: string }[] }[] } } };
          if (status !== 200) throw new Error("Horizon did not return the transaction.");
          const left = body._embedded.records.filter((r) => r.transaction_successful).flatMap((r) => r.asset_balance_changes ?? []).filter((b) => b.from === KNOWN_V2_POOLS.YieldBloxV2 && (b.asset_code ?? "XLM") === l.asset);
          const sum = left.reduce((n, b) => n + Number(b.amount), 0);
          said.push(`${int(sum)} ${l.asset}`);
          if (Math.abs(sum - l.amount) > 0.01) return fail(`${said.join(", ")} left the pool. We wrote ${int(l.amount)} ${l.asset}.`);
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
    freeze: find(s.steps, /^Trigger in Active mode/), loan: find(s.steps, /^Borrow of 50,000/), withdraw: find(s.steps, /^Supplier withdraws/), repay: find(s.steps, /^Borrower repays/), recover: find(s.steps, /^Recovery, sent by an outsider/),
    three: find(s.steps, /^Hand-over with three/), four: find(s.steps, /^Multisig offers the status-admin/), back: find(s.steps, /^Multisig accepts it$/),
  };

  out.push({
    id: "code", net: "testnet", title: "The emergency stop on testnet runs the code in our repository",
    how: "For both emergency stops and their policy engines: downloads the contract's own code, hashes it here and compares it with deployments/testnet.json. Fails if a contract borrows its code. Then checks that each one was created directly from that code, with the right owner, so nobody could hide anything in it first.",
    links: [at("Emergency stop", k.guardian.id), at("Policy engine", k.policy_engine.id), { label: "Published hashes", href: "https://github.com/Dakshhhhh-ops/firebreak/blob/main/deployments/testnet.json" }],
    check: async (c) => {
      const dao = d.accounts.dao;
      for (const [name, x, args] of [["emergency stop", d.contracts.guardian, [dao, null]], ["engine", d.contracts.policy_engine, [dao, d.contracts.guardian.id]], ["emergency stop", k.guardian, [multisig.account, null]], ["engine", k.policy_engine, [multisig.account, k.guardian.id]]] as const) {
        const { sha } = await codeOf(c.testnet, x.id);
        if (sha !== x.wasm_sha256) return fail(`The ${name} ${x.id.slice(0, 5)}… runs ${sha.slice(0, 12)}…, not ${String(x.wasm_sha256).slice(0, 12)}….`);
        if (!x.tx) throw new Error("The record doesn't name the transaction that created it.");
        const made = await readCreation(c.testnet, x.tx);
        if (!made.ok || made.contract !== x.id || made.wasm !== sha || String(made.args) !== String(args)) return fail(`The ${name} ${x.id.slice(0, 5)}… was not created directly from this code for the right owner.`);
      }
      return pass(`All four own this code and were created directly from it: emergency stop ${String(k.guardian.wasm_sha256).slice(0, 12)}…, engine ${String(k.policy_engine.wasm_sha256).slice(0, 12)}….`);
    },
  }, {
    id: "same", net: "testnet", title: "Our test pool and its admin contract run the same code as FixedV2.1 and its admin contract",
    how: "Reads each contract's own entry on both networks and compares the code hashes. Fails if one of them borrows its code.",
    links: [at("Test pool", k.pool.id), at("Test admin contract", k.status_admin.id), at("FixedV2.1", FIXED, "public")],
    check: async (c) => {
      const [a, b, x, y] = await Promise.all([c.testnet.instance(k.pool.id), c.mainnet.instance(s.copies.pool), c.testnet.instance(k.status_admin.id), c.mainnet.instance(s.copies.status_admin)]);
      if ([a, b, x, y].some((i) => i?.borrowed)) return fail("One of them runs code borrowed from another contract.");
      if (![a, b, x, y].every((i) => i?.wasm)) throw new Error("One of the contracts could not be read.");
      return { pass: a!.wasm === b!.wasm && x!.wasm === y!.wasm, detail: `Pool ${a!.wasm!.slice(0, 12)}… and ${b!.wasm!.slice(0, 12)}…. Admin contract ${x!.wasm!.slice(0, 12)}… and ${y!.wasm!.slice(0, 12)}…. The money, the prices and the owners' keys on testnet are ours.` };
    },
  });
  needs({ calm: find(main, /^Trigger at a normal price/) }, (x) => ({
    id: "calm", net: "testnet", title: "At a normal price, pulling the emergency stop was refused",
    how: "Reads the transaction: someone called trigger, and it failed.", links: [tx("The refused call", x.calm)],
    check: async (c) => {
      const t = await readTx(c.testnet, x.calm), code = await errorCode(c.testnet, x.calm);
      return { pass: !t.ok && t.fn === "trigger" && t.contract === d.contracts.policy_engine.id && (code === null || code === "3"), detail: `${t.fn} ${t.ok ? "went through" : "was refused"} at ledger ${int(t.ledger)}. ${code ? `Error ${code}, NotTripped.` : "The error number is no longer on the network. It is saved in our repository."}` };
    },
  }));
  needs({ freeze: h.freeze }, (x) => ({
    id: "outsider", net: "testnet", title: "Someone who is not an owner stopped the pool",
    how: "Reads the transaction and checks that neither the owner account nor any of its 7 keys sent or signed it. That the price was bad at that moment is in our record and is not checked here.", links: [tx("The stop", x.freeze)],
    check: async (c) => {
      const t = await readTx(c.testnet, x.freeze), { keys } = await keysOf(c.testnet, multisig.account), owners = [...t.envelopeSigners(keys), ...t.authSigners(keys)];
      return { pass: t.ok && t.fn === "trigger" && t.contract === k.policy_engine.id && t.args[0] === k.pool.id && t.source !== multisig.account && !keys.includes(t.source) && !owners.length, detail: `${t.fn} ${t.ok ? "went through" : "failed"} at ledger ${int(t.ledger)}, sent by ${t.source.slice(0, 5)}…, with ${owners.length || "no"} owner signatures.` };
    },
  }));
  needs({ freeze: h.freeze, loan: h.loan, recover: h.recover }, (x) => ({
    id: "loan", net: "testnet", title: "While the pool was stopped, a new loan was refused",
    how: "Reads the loan request and checks that it failed between the stop and the reopening.", links: [tx("The refused loan", x.loan), tx("The stop", x.freeze)],
    check: async (c) => {
      const [a, t, b, code] = await Promise.all([readTx(c.testnet, x.freeze), readTx(c.testnet, x.loan), readTx(c.testnet, x.recover), errorCode(c.testnet, x.loan)]);
      const borrows = (t.args[3] as { request_type: number }[] | undefined)?.some((r) => r.request_type === 4);
      return { pass: !t.ok && t.fn === "submit" && t.contract === k.pool.id && !!borrows && a.ok && a.ledger < t.ledger && t.ledger < b.ledger && (code === null || code === "1206"), detail: `The loan ${t.ok ? "went through" : "was refused"} at ledger ${int(t.ledger)}. The stop was at ${int(a.ledger)}, the reopening at ${int(b.ledger)}. ${code ? `Error ${code}, Blend's "invalid pool status".` : "The error number is no longer on the network. It is saved in our repository."}` };
    },
  }));
  needs({ freeze: h.freeze, withdraw: h.withdraw, repay: h.repay, recover: h.recover }, (x) => ({
    id: "exit", net: "testnet", title: "While it was stopped, people could still withdraw and repay",
    how: "Reads both transactions and checks that they went through between the stop and the reopening.", links: [tx("Withdrawal", x.withdraw), tx("Repayment", x.repay)],
    check: async (c) => {
      const [a, w, r, b] = await Promise.all([x.freeze, x.withdraw, x.repay, x.recover].map((id) => readTx(c.testnet, id)));
      // Blend's request types: 1 withdraw, 5 repay.
      const did = (t: Seen, type: number) => t.ok && t.contract === k.pool.id && a.ledger < t.ledger && t.ledger < b.ledger && (t.args[3] as { request_type: number }[] | undefined)?.some((q) => q.request_type === type);
      return { pass: !!did(w, 1) && !!did(r, 5), detail: `Withdrawal at ledger ${int(w.ledger)}: ${w.ok ? "went through" : "failed"}. Repayment at ${int(r.ledger)}: ${r.ok ? "went through" : "failed"}. The pool was stopped from ${int(a.ledger)} to ${int(b.ledger)}.` };
    },
  }));
  needs({ three: h.three, four: h.four }, (x) => ({
    id: "signatures", net: "testnet", title: "Three owner signatures can't hand over control. Four can",
    how: "Reads the same hand-over sent twice and counts the owner signatures in each one that are really valid.", links: [tx("With three, refused", x.three), tx("With four, accepted", x.four)],
    check: async (c) => {
      const { keys, needed } = await keysOf(c.testnet, multisig.account), a = await readTx(c.testnet, x.three), b = await readTx(c.testnet, x.four);
      const n = (t: Seen) => new Set([...t.authSigners(keys), ...(t.source === multisig.account ? t.envelopeSigners(keys) : [])]).size;
      const same = [a, b].every((t) => t.fn === "transfer_ownership" && t.contract === k.status_admin.id && t.args[0] === k.guardian.id);
      return { pass: same && !a.ok && n(a) === 3 && b.ok && n(b) === 4 && needed === 4 && keys.length === 7, detail: `${n(a)} valid signatures: ${a.ok ? "accepted" : "refused"}. ${n(b)} valid signatures: ${b.ok ? "accepted" : "refused"}. The account needs ${needed} of ${keys.length}.` };
    },
  }));
  needs({ back: h.back }, (x) => ({
    id: "back", net: "testnet", title: "The owners took control back, and have it now",
    how: "Reads the transaction, then asks the admin contract who owns it at this moment.", links: [tx("Taking it back", x.back), at("The admin contract", k.status_admin.id)],
    check: async (c) => {
      const t = await readTx(c.testnet, x.back), now = await c.testnet.call(k.status_admin.id, "get_owner");
      if (!now.ok) throw new Error("The admin contract did not answer.");
      return { pass: t.ok && t.fn === "accept_ownership" && t.contract === k.status_admin.id && now.value === multisig.account, detail: `${t.fn} ${t.ok ? "went through" : "failed"} at ledger ${int(t.ledger)}. Owner now: ${now.value === multisig.account ? "the 4-of-7 account" : String(now.value).slice(0, 5) + "…"}.` };
    },
  }));
  return out;
}
