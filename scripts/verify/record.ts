// What scripts/verify.ts checks: every recorded contract and transaction, and the saved copy of what the network answered.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { scValToNative, sha256, xdr } from "../../packages/sdk/src/index.ts";
import { DOOR_RECORD, LOG_RECORD, type DoorRecord } from "../door-lib.ts";
import { loadEvidence } from "../evidence.ts";
import {
  DEPLOYMENTS,
  EVIDENCE,
  RECORD,
  callOf,
  loadRecord,
  type ContractEntry,
  type DeployRecord,
  type TxEntry,
} from "../lib.ts";
import type { SwitchRecord } from "../switch.ts"; // only the type, because switch.ts runs when it is loaded
import { HEADLINE, LOCKS, WORST_RECORD, type WorstRecord } from "../worst-price-log.ts";
import type { LiquidationRecord } from "../liquidation-pair.ts"; // only the type, because liquidation-pair.ts runs when it is loaded

const args = process.argv.slice(2);
export const offline = args.includes("--offline");
const file = args.find((a) => !a.startsWith("--")) ?? RECORD;
/** The pools of the emergency stop. */
export const rec: DeployRecord = JSON.parse(readFileSync(file, "utf8"));

type Named<T> = [name: string, what: T];
const inside = (where: string, set: Record<string, ContractEntry> = {}) =>
  Object.entries(set).map(([n, c]): Named<ContractEntry> => [`${where}.${n}`, c]);
const steps = (where: string, list: { step: string; tx: TxEntry }[] = []) =>
  list.map((s): Named<TxEntry> => [`${where}: ${s.step}`, s.tx]);
const setup = (where: string, list: TxEntry[] = []) =>
  list.map((t): Named<TxEntry> => [`${where} setup: ${t.note}`, t]);

export const contracts = [
  ...Object.entries(rec.contracts),
  ...inside("sandbox", rec.sandbox?.contracts),
  ...inside("status_admin", rec.status_admin?.contracts),
  ...inside("twins", rec.twins?.contracts),
];
/** Every recorded transaction, with the place in the record where it stands. */
export const txs: Named<TxEntry>[] = [
  ...Object.entries(rec.transactions),
  ...steps("scenario", rec.scenario?.steps),
  ...setup("scenario", rec.scenario?.setup),
  ...(rec.scenario?.bot ?? []).flatMap((b, i): Named<TxEntry>[] => [
    [`bot run ${i + 1}: bad price`, b.price],
    [`bot run ${i + 1}: trigger`, b.trigger],
  ]),
  ...steps("status-admin", rec.status_admin?.steps),
  ...setup("status-admin", rec.status_admin?.setup),
  ...steps("sandbox", rec.sandbox?.walkthrough),
  ...(rec.twins?.steps ?? []).flatMap((s) => steps(`twins ${s.pool}`, [s])),
  ...setup("twins", rec.twins?.setup),
  ...(rec.twins?.race?.rounds ?? []).flatMap((r, i): Named<TxEntry>[] => [
    [`race ${i + 1}: bad price`, r.price],
    [`race ${i + 1}: attack`, r.borrow],
    [`race ${i + 1}: trigger`, r.trigger],
  ]),
];

/** The pools with the lock have records of their own: one pair for the story and for visitors, one for the attack log. */
export const pairs = Object.entries({ door: DOOR_RECORD, attack: LOG_RECORD }).flatMap(([where, path]) => {
  const r = loadRecord<DoorRecord>(path);
  return r ? [{ where, r }] : [];
});
for (const { where, r } of pairs) {
  contracts.push(...inside(where, r.contracts));
  for (const [n, t] of Object.entries(r.transactions)) txs.push([`${where}: ${n}`, t]);
  for (const s of r.story?.steps ?? []) txs.push(...steps(`${where} story, ${s.pool}`, [s]));
  txs.push(...setup(`${where} story`, r.story?.setup));
  if (r.pair)
    for (const k of ["price", "open", "straight", "door"] as const) txs.push([`${where} pair, ${k}`, r.pair[k]]);
}

/** The lock at a pool whose admin can only set the status: on Blend v2's code, and on a copy of BLNT V3's. One pool each, so they aren't pairs. */
export const switches = [
  ["switch", "testnet-switch.json"],
  ["switch blnt", "testnet-switch-blnt.json"],
].flatMap(([where, file]) => {
  const sw = loadRecord<SwitchRecord>(join(DEPLOYMENTS, file));
  return sw ? [{ where, sw, blnt: "price_contract" in sw.contracts }] : [];
});
for (const { where, sw } of switches) {
  contracts.push(...inside(where, sw.contracts));
  for (const [n, t] of Object.entries(sw.transactions)) txs.push([`${where}: ${n}`, t]);
  txs.push(...steps(`${where} story`, sw.story?.steps), ...setup(`${where} story`, sw.story?.setup));
}

/** The lock with the worst-price rule. */
export const worst = loadRecord<WorstRecord>(WORST_RECORD);
/** The attack of its story: the same request to the lock before and to the new one. */
export const worstAttack = LOCKS.flatMap((lock) => worst?.story?.steps.find((s) => s.attack && s.pool === lock) ?? []);
if (worst)
  for (const lock of LOCKS.map((l) => `${l}_lock`)) {
    contracts.push([`worst.${lock}`, worst.contracts[lock]]);
    txs.push([`worst: deploy_${lock}`, worst.transactions[`deploy_${lock}`]]);
  }
for (const s of worstAttack) txs.push(...steps(`worst story, ${s.pool} lock`, [s]));
/** The round of the first page, and the four calls before it that set both locks to 18 earlier prices. */
export const headline = worst?.headline;
export const raised = headline
  ? Object.entries(worst!.transactions).filter(([n]) => n.endsWith("_min_history_18"))
  : [];
if (headline)
  txs.push(
    ...HEADLINE.map((k): Named<TxEntry> => [`worst headline, ${k}`, headline[k]]),
    ...raised.map(([n, t]): Named<TxEntry> => [`worst: ${n}`, t]),
  );

/** The lock v3, at a pair of its own: the lock before the rule next to the new one. The pairs above stay as they were. */
export const v3 = loadRecord<WorstRecord>(join(DEPLOYMENTS, "testnet-lock-v3.json"));
if (v3) {
  for (const lock of LOCKS.map((l) => `${l}_lock`)) {
    contracts.push([`v3.${lock}`, v3.contracts[lock]]);
    txs.push([`v3: deploy_${lock}`, v3.transactions[`deploy_${lock}`]]);
  }
  for (const s of v3.story?.steps ?? []) txs.push(...steps(`v3 story, ${s.pool} lock`, [s]));
}

/** Two liquidation fills at lock v3, one in an honest crash and one at a pushed price. */
export const liquidation = loadRecord<LiquidationRecord>(join(DEPLOYMENTS, "testnet-liquidation-v3.json"));
if (liquidation) txs.push(...steps("v3 liquidation", liquidation.steps), ...setup("v3 liquidation", liquidation.setup));

/** The two sample vaults of the page #/app, and their test feeds. */
export const app = loadRecord<{ contracts: Record<string, ContractEntry>; transactions: Record<string, TxEntry> }>(
  join(DEPLOYMENTS, "testnet-any-app.json"),
);
if (app) {
  contracts.push(...inside("app", app.contracts));
  for (const [n, t] of Object.entries(app.transactions)) txs.push([`app: ${n}`, t]);
}

/** The hashes of all of them. */
export const known = new Set(txs.map(([, t]) => t.hash));

export const files = loadEvidence(EVIDENCE);
export function saved(hash: string | null): any {
  const e = files.get(hash ?? "");
  if (!e) throw new Error(`no saved copy of ${hash}`);
  return e;
}
/** What a transaction returned, and its events. Its result holds a hash of both, so neither can be edited alone. */
export function outcomeOf(hash: string | null): { value: unknown; events: xdr.ContractEvent[] } {
  const { resultXdr, resultMetaXdr } = saved(hash);
  const { operations, sorobanMeta } = (
    xdr.TransactionMeta.fromXDR(resultMetaXdr, "base64") as unknown as {
      v4: { operations: { events: xdr.ContractEvent[] }[]; sorobanMeta: { returnValue: xdr.ScVal } };
    }
  ).v4;
  const { returnValue } = sorobanMeta;
  const events = operations.flatMap((o) => o.events),
    image = new xdr.InvokeHostFunctionSuccessPreImage({ returnValue, events });
  const result = xdr.TransactionResult.fromXDR(resultXdr, "base64").toJson() as {
    result: { tx_success?: { op_inner: { invoke_host_function: { success: string } } }[] };
  };
  if (result.result.tx_success?.[0].op_inner.invoke_host_function.success !== sha256(image.toXDR()))
    throw new Error(`the saved return value of ${hash} doesn't match its result`);
  return { value: scValToNative(returnValue), events };
}
export const returned = (hash: string | null) => outcomeOf(hash).value;
export const seconds = (from: TxEntry, to: TxEntry) =>
  Number(saved(to.hash).createdAt) - Number(saved(from.hash).createdAt);

/** What a transaction calls, from its signed envelope. */
export const signed = (t: TxEntry) => callOf(saved(t.hash).envelopeXdr);
let worked: ({ t: TxEntry } & ReturnType<typeof callOf>)[] | undefined;
/** Every recorded call that worked, newest first. */
export const calls = () =>
  (worked ??= [...new Map(txs.filter(([, t]) => t.ok && files.has(t.hash)).map(([, t]) => [t.hash, t])).values()]
    .map((t) => ({ t, ...signed(t) }))
    .sort((a, b) => b.t.ledger - a.t.ledger));

/** One request to a pool or to its lock, as Blend's `submit` takes it. */
export type Ask = { address: string; amount: bigint; request_type: number };
