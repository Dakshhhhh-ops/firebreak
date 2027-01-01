// The record against the network itself.
import {
  Chain,
  Keypair,
  TESTNET_HORIZON,
  busy,
  onChainError,
  readIncident,
  sleep,
} from "../../packages/sdk/src/index.ts";
import { CLOSED } from "../door-lib.ts";
import { FIXED_V2, type ContractEntry, type TxEntry } from "../lib.ts";
import { contracts, pairs, rec, saved, switches, txs } from "./record.ts";
import { attempt, inParallel, recorded, report } from "./report.ts";

type Set = Record<string, ContractEntry>;
const plain = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? String(x) : x));

/** Where the transactions of the races stood in their ledgers. Only the network knows it. */
const places = new Map(
  (rec.twins?.race?.rounds ?? []).flatMap((r) => [
    [r.borrow.hash, r.borrow_order],
    [r.trigger.hash, r.trigger_order],
  ]),
);
export function listUnasked(): void {
  for (const [hash, place] of places) recorded(`race: ${hash} was number ${place} in its ledger`);
}

export async function askNetwork(freeze: { id: number; hash: string } | undefined): Promise<void> {
  const chain = new Chain();
  await chain.assertTestnet();
  if (freeze)
    await attempt("the engine still holds the same evidence hash", async () => {
      const h = (await readIncident(chain, rec.contracts.policy_engine.id, freeze.id))?.evidence_hash;
      return h && Buffer.from(h).toString("hex") === freeze.hash
        ? null
        : `it holds ${h && Buffer.from(h).toString("hex")}`;
    });
  await askCode(chain);
  await inParallel(
    Object.entries({ main: rec.contracts, ...(rec.sandbox && { sandbox: rec.sandbox.contracts }) }),
    ([where, set]) => askStop(chain, where, set),
  );
  await askStatusAdmin(chain);
  await askTwins(chain);
  await askPairs(chain);
  await askSwitches(chain);
  await askErrors(chain);
  await askHorizon();
}

async function askCode(chain: Chain): Promise<void> {
  await inParallel(contracts, ([name, c]) =>
    attempt(`contract ${name} ${c.id}`, async () => {
      if (c.wasm_sha256 === null) {
        const { executable } = await chain.server.getContractInstance(c.id);
        return executable.type === "contractExecutableStellarAsset" ? null : "not a Stellar Asset Contract";
      }
      const h = await chain.wasmHash(c.id);
      return h === c.wasm_sha256 ? null : `network runs ${h}, record says ${c.wasm_sha256}`;
    }),
  );
}

/** Asks a contract for an address and compares it. */
async function askAddress(chain: Chain, what: string, contract: string, view: string, want: string): Promise<void> {
  await attempt(what, async () => {
    const got = await chain.view(contract, view);
    return got === want ? null : `${view} is ${got}`;
  });
}
async function askFactory(
  chain: Chain,
  where: string,
  pool: string,
  factory = rec.contracts.pool_factory.id,
): Promise<void> {
  await attempt(`${where}: the pool was deployed by the recorded factory`, async () =>
    (await chain.view(factory, "is_pool", { pool_address: pool })) ? null : "is_pool is false",
  );
}

async function askStop(chain: Chain, where: string, { pool, guardian, policy_engine }: Set): Promise<void> {
  await askFactory(chain, where, pool.id);
  await askAddress(chain, `${where}: the pool admin is the guardian`, pool.id, "get_admin", guardian.id);
  await attempt(`${where}: the policy lane is ready`, async () =>
    (await chain.view(guardian.id, "is_ready", { pool: pool.id, engine: policy_engine.id }))
      ? null
      : "is_ready is false",
  );
}

async function askStatusAdmin(chain: Chain): Promise<void> {
  if (!rec.status_admin) return;
  const {
    contracts: { pool, status_admin, rehearsal, guardian, policy_engine },
    multisig,
  } = rec.status_admin;
  await attempt("status_admin: runs the same code as the status-admin of Fixed v2.1 on mainnet", async () => {
    const h = await busy(() =>
      new Chain("https://mainnet.sorobanrpc.com", "Public Global Stellar Network ; September 2015").wasmHash(
        FIXED_V2.status_admin,
      ),
    );
    return h === status_admin.wasm_sha256 ? null : `mainnet runs ${h}, record says ${status_admin.wasm_sha256}`;
  });
  await askFactory(chain, "status_admin", pool.id);
  for (const [what, contract, view, want] of [
    ["the pool admin is the status-admin", pool, "get_admin", status_admin.id],
    ["the multisig has the status-admin back", status_admin, "get_owner", multisig.account],
    ["the multisig has the rehearsal contract back", rehearsal, "get_owner", multisig.account],
    ["the DAO of the guardian is the multisig", guardian, "dao", multisig.account],
    ["the DAO of the engine is the multisig", policy_engine, "dao", multisig.account],
    ["the engine points at the guardian", policy_engine, "guardian", guardian.id],
  ] as const)
    await askAddress(chain, `status_admin: ${what}`, contract.id, view, want);
  await attempt("status_admin: the owner needs 4 of 7 signatures", async () => {
    // From the ledger itself, by the RPC server: Horizon's page for accounts answered 500 for hours on 28 December 2026.
    const a = await busy(() => chain.server.getAccountEntry(multisig.account)),
      [own, low, med, high] = a.thresholds.value;
    const raw = (key: Uint8Array) => Buffer.from(key).toString("hex"),
      known = new Set(multisig.signers.map((k) => raw(Keypair.fromPublicKey(k).rawPublicKey())));
    const able = a.signers.filter((s) => s.weight > 0);
    const same =
      own === 0 &&
      able.length === 7 &&
      able.every((s) => s.weight === 1 && s.key.type === "signerKeyTypeEd25519" && known.has(raw(s.key.ed25519.value)));
    return same && low === 4 && med === 4 && high === 4
      ? null
      : `thresholds ${low}/${med}/${high}, own key ${own}, signers ${able.map((s) => s.weight)}`;
  });
}

/** Everything two pools have to share, or why this one doesn't count. `differs` names the setting that may be another. */
async function terms(chain: Chain, pool: string, differs: "status" | "min_collateral"): Promise<string> {
  if (!(await chain.view(rec.contracts.pool_factory.id, "is_pool", { pool_address: pool })))
    return "not from the recorded factory";
  const { [differs]: _, ...config } = await chain.view<Record<string, unknown>>(pool, "get_config");
  const assets = await chain.view<string[]>(pool, "get_reserve_list");
  const reserves = await Promise.all(
    assets.map(async (asset) => (await chain.view<{ config: unknown }>(pool, "get_reserve", { asset })).config),
  );
  return plain({ config, assets, reserves });
}

async function askTwins(chain: Chain): Promise<void> {
  if (!rec.twins) return;
  const id = (n: string) => rec.twins!.contracts[n].id,
    pools = ["control_pool", "protected_pool"].map(id);
  await attempt("twins: both pools have the same factory, feed, limits and reserves", async () => {
    const [a, b] = await Promise.all(pools.map((p) => terms(chain, p, "status")));
    return a === b && a.includes(id("feed")) ? null : `${a} and ${b}`;
  });
  await attempt("twins: only the protected pool has a guardian, and it is ready", async () => {
    const [a, b] = await Promise.all(pools.map((p) => chain.view(p, "get_admin")));
    if (a !== rec.accounts.dao || b !== id("protected_guardian")) return `admins are ${a} and ${b}`;
    return (await chain.view(id("protected_guardian"), "is_ready", {
      pool: pools[1],
      engine: id("protected_policy_engine"),
    }))
      ? null
      : "is_ready is false";
  });
}

async function askPairs(chain: Chain): Promise<void> {
  for (const { where, r } of pairs) {
    const id = (n: string) => r.contracts[n].id,
      pools = ["open_pool", "door_pool"].map(id);
    await attempt(`${where}: both pools have the same factory, feed, limits and reserves, and are Active`, async () => {
      const [a, b] = await Promise.all(pools.map((p) => terms(chain, p, "min_collateral")));
      return a === b && a.includes(id("feed_a")) && a.includes('"status":1') ? null : `${a} and ${b}`;
    });
    await attempt(`${where}: only one pool has the door, and it is closed`, async () => {
      const [a, b] = await Promise.all(pools.map((p) => chain.view(p, "get_admin")));
      const least = (await chain.view<{ min_collateral: bigint }>(pools[1], "get_config")).min_collateral;
      return a === r.accounts.dao && b === id("door") && least === CLOSED && (await chain.view(id("door"), "installed"))
        ? null
        : `admins ${a} and ${b}, min_collateral ${least}`;
    });
    await askRules(chain, where, r, pools[1]);
  }
}

/** `pool`: the address that the lock takes for its pool. */
async function askRules(
  chain: Chain,
  where: string,
  {
    contracts: set,
    rules,
  }: { contracts: Set; rules: { asset: string; symbol: string; cap: string; max_gap_bps: number }[] },
  pool: string,
): Promise<void> {
  await attempt(`${where}: the door has the recorded rules, and its engine asks feed B as well as feed A`, async () => {
    for (const { asset, symbol, cap, max_gap_bps } of rules) {
      const rule = await chain.view<{ cap: bigint; max_gap_bps: number }>(set.door.id, "rule", { asset });
      const policy = await chain.view<{ feed: string; refs: { source: [string, string] }[] }>(set.engine.id, "policy", {
        pool,
        asset,
      });
      if (
        String(rule.cap) !== cap ||
        rule.max_gap_bps !== max_gap_bps ||
        policy.feed !== set.feed_a.id ||
        policy.refs.length !== 1 ||
        !plain(policy.refs[0].source).includes(set.feed_b.id)
      )
        return `${symbol}: ${plain({ rule, policy })}`;
    }
    return null;
  });
}

async function askSwitches(chain: Chain): Promise<void> {
  for (const { where, sw } of switches) {
    const id = (n: string) => sw.contracts[n].id;
    await attempt(
      `${where}: the pool obeys the status admin, that one the switch, and the switch the door, which has it frozen`,
      async () => {
        const [admin, owner, inCharge, { status }, installed] = await Promise.all([
          chain.view(id("pool"), "get_admin"),
          chain.view(id("status_admin"), "get_owner"),
          chain.view(id("switch"), "get_admin"),
          chain.view<{ status: number }>(id("pool"), "get_config"),
          chain.view(id("door"), "installed"),
        ]);
        return admin === id("status_admin") &&
          owner === id("switch") &&
          inCharge === id("door") &&
          status === sw.closed_status &&
          installed
          ? null
          : `${admin}, ${owner}, ${inCharge}, status ${status}, installed ${installed}`;
      },
    );
    await askFactory(chain, where, id("pool"), sw.contracts.pool_factory?.id);
    await askRules(chain, where, sw, id("switch"));
  }
}

/** Why each failed transaction failed. Horizon doesn't keep the contract's error, and the RPC only for about a week. */
async function askErrors(chain: Chain): Promise<void> {
  const failed = txs.filter(([, t]) => !t.ok);
  let forgotten = 0;
  await inParallel(failed, async ([name, t]) => {
    const r = await chain.server._getTransaction(t.hash).catch((e) => String(e));
    if (typeof r !== "string" && r.status === "NOT_FOUND") {
      forgotten++;
      return;
    }
    const error = typeof r === "string" ? r : onChainError(r.diagnosticEventsXdr ?? []);
    report(error === t.error, `error ${t.hash} ${name}`, `the network says ${error}, the record says ${t.error}`);
  });
  if (forgotten)
    console.log(
      `     ${forgotten} of ${failed.length} errors could only be compared with the saved evidence, because the RPC no longer has them. They are not in the count`,
    );
}

/** Every transaction, as Horizon has it. */
async function askHorizon(): Promise<void> {
  await inParallel(txs, ([name, t]) => attempt(`tx ${t.hash} ${name}`, () => compare(t)));
}
async function compare(t: TxEntry): Promise<string | null> {
  const ask = () => busy(() => fetch(`${TESTNET_HORIZON}/transactions/${t.hash}`));
  let r = await ask();
  for (let i = 0; i < 6 && (r.status === 429 || r.status >= 500); i++) {
    await sleep(Math.min(60, Number(r.headers.get("retry-after")) || 2 ** i) * 1000);
    r = await ask();
  }
  if (!r.ok) return `horizon ${r.status}`;
  const b = (await r.json()) as {
    successful: boolean;
    ledger: number;
    created_at: string;
    result_xdr: string;
    paging_token: string;
  };
  if (b.successful !== t.ok || b.ledger !== t.ledger)
    return `network has ledger ${b.ledger}, successful=${b.successful}`;
  if (Date.parse(b.created_at) !== Date.parse(t.closed_at))
    return `it closed at ${b.created_at}, the record says ${t.closed_at}`;
  if (b.result_xdr !== saved(t.hash).resultXdr) return "the saved result differs from the network";
  const place = Number((BigInt(b.paging_token) >> 12n) & 0xfffffn); // Horizon packs ledger, place and operation into one number
  return (places.get(t.hash) ?? place) === place
    ? null
    : `it was number ${place} in its ledger, the record says ${places.get(t.hash)}`;
}
