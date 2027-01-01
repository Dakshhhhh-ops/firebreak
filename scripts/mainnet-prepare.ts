// Prepares, and never sends, the smallest real step on the main network: the code of the policy engine and of lock v3 uploaded, your own policy engine,
// and your own lock v3 that is installed on no pool. Every transaction is built with the real sequence number of --source, simulated on mainnet's RPC,
// assembled with the simulated resource fee, and written unsigned to the out folder. You sign and send each yourself, with the printed command.
//   node scripts/mainnet-prepare.ts --source <G… your mainnet account> [--out mainnet-prepared] [--pool <C… a pool of your own>]
//   node scripts/mainnet-prepare.ts --source <G…> --option b   a tiny Blend v2.1 pool of your own with the lock installed on it, in rounds:
//     each run reads the network, skips what is there, and writes the next transactions that can be simulated now. Sign and send them, run it again,
//     until it prints "done: the pool's admin is the lock". Six rounds from an empty account
//   --network testnet   the same on the test network, with the stand-ins of --stand-ins (default deployments/testnet-test-pool.json) for Blend's factory,
//                       the price sources and the tokens. scripts/mainnet-rehearsal.ts runs the whole loop there with a new Friendbot account
//   node --test scripts/mainnet-prepare.test.ts     the fee arithmetic, the rounds, and that this file has no way to sign or send
// Without --pool the lock names your own account as its pool. It can then never be installed: install asks the pool for its admin, and an account is no pool.
// Run it again after each transaction lands: what is on the network already is skipped, and what needed it can then be simulated exactly.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { keccak_256 } from "../packages/sdk/node_modules/@noble/hashes/sha3.js";
import {
  Address,
  Operation,
  TransactionBuilder,
  contract,
  rpc,
  scValToNative,
  xdr,
} from "../packages/sdk/src/index.ts";
import { loadEvidence } from "./evidence.ts";
import { contractId } from "./lib.ts";
import { EXAMPLE, ownerCalls, title, type Settings } from "./new-pool.ts";

const ROOT = resolve(import.meta.dirname, "..");
const PUBLIC = "Public Global Stellar Network ; September 2015",
  TESTNET = "Test SDF Network ; September 2015";
const MAINNET_RPC = process.env.MAINNET_RPC ?? "https://rpc.lightsail.network",
  TESTNET_RPC = process.env.TESTNET_RPC ?? "https://soroban-testnet.stellar.org";
/** The network's base reserve, 0.5 XLM since protocol 10. Contract data and code are not subentries of an account, so these transactions don't change it. */
export const BASE_RESERVE = 5_000_000n;
export const CODE = {
  engine: {
    file: "deployments/wasm/firebreak_policy.wasm",
    sha256: "52e56b1268d4677697d0d3d15fedf25517358d7c953ed31d5003216508642ec5",
  },
  lock: {
    file: "deployments/wasm/firebreak_door_v3.wasm",
    sha256: "5b65c0b38cb6a8053bf00974edab5f1e328bf99f46bbb6b398cb31006fa39142",
  },
};

// ---------------------------------------------------------------- the arithmetic, checked by scripts/mainnet-prepare.test.ts
export const xlm = (stroops: bigint) =>
  `${stroops < 0n ? "-" : ""}${(stroops < 0n ? -stroops : stroops) / 10_000_000n}.${String((stroops < 0n ? -stroops : stroops) % 10_000_000n).padStart(7, "0")}`;
/** What an account can spend: its balance less the reserve of its two base entries and its subentries, and less what its offers have promised to sell. */
// shortcut: sponsorships are ignored, so an account that sponsors others has less to spend than this says. Read num_sponsoring from Horizon if that matters
export const spendable = (balance: bigint, subentries: number, selling = 0n) =>
  balance - BigInt(2 + subentries) * BASE_RESERVE - selling;
/** The most a transaction can be charged: its inclusion fee and the resource fee the simulation asked for. Unused rent and event fees are refunded after. */
export const maxFee = (inclusion: bigint, resource: bigint) => inclusion + resource;
export const total = (rows: { fee: bigint; restore?: bigint; reserve: bigint }[]) =>
  rows.reduce((s, r) => s + r.fee + (r.restore ?? 0n) + r.reserve, 0n);

// ---------------------------------------------------------------- reading the network: getLatestLedger, getLedgerEntries, getFeeStats, simulateTransaction only
const read = (url: string) => new rpc.Server(url);
const salt = (label: string) => createHash("sha256").update(label).digest();
/** The address `deployer` gets for a contract it creates with `salt` on the network with `passphrase`, known before the contract is made. */
export const deployedAt = (deployer: string, s: Buffer, passphrase = PUBLIC) =>
  contractId(
    xdr.ContractIdPreimage.contractIdPreimageFromAddress(
      new xdr.ContractIdPreimageFromAddress({ address: new Address(deployer).toScAddress(), salt: s }),
    ),
    passphrase,
  );
const codeKey = (hash: string) =>
  xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, "hex") }));
/** Where Blend's v2 factory puts a pool: it creates it with the salt keccak256(salt ‖ the admin's G… address). Checked in mainnet-prepare.test.ts against a testnet pool. */
export const poolAt = (factory: string, s: Buffer, admin: string, passphrase = PUBLIC) =>
  deployedAt(factory, Buffer.from(keccak_256(Buffer.concat([s, Buffer.from(admin)]))), passphrase);
const instanceKey = (id: string) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(id).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
/** Live on the network, or archived and needing a restore, or not there. */
async function where(server: rpc.Server, key: xdr.LedgerKey): Promise<"live" | "archived" | "missing"> {
  const {
    entries: [e],
    latestLedger,
  } = await server.getLedgerEntries(key);
  return !e ? "missing" : (e.liveUntilLedgerSeq ?? 0) >= latestLedger ? "live" : "archived";
}

/** The admin a Blend pool has been offered to with propose_admin and that hasn't taken it yet: the pool keeps it under "PropAdmin", in its instance or as a temporary entry. */
async function proposed(server: rpc.Server, pool: string): Promise<string | undefined> {
  const key = xdr.ScVal.scvSymbol("PropAdmin");
  const temporary = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(pool).toScAddress(),
      key,
      durability: xdr.ContractDataDurability.temporary,
    }),
  );
  const { entries, latestLedger } = await server.getLedgerEntries(instanceKey(pool), temporary);
  // Read through the entry's JSON form (snake_case, addresses as G…/C… strings), the same as testnet's saved results are read in measured() below
  type Data = {
    contract_data: {
      val: {
        contract_instance?: { storage?: { key: { symbol?: string }; val: { address?: string } }[] };
        address?: string;
      };
    };
  };
  for (const e of entries) {
    const { val } = (JSON.parse(JSON.stringify(e.val, (_k, v) => (typeof v === "bigint" ? v.toString() : v))) as Data)
      .contract_data;
    if (val.contract_instance) {
      const hit = val.contract_instance.storage?.find((m) => m.key.symbol === "PropAdmin");
      if (hit) return hit.val.address;
    } else if ((e.liveUntilLedgerSeq ?? 0) >= latestLedger) return val.address;
  }
  return undefined;
}

/** Blend v2.1's pool factory: examples/new-pool.json, and in packages/census/snapshots/census-2026-12-27.json the factory ("PoolFact") of backstop CCS4AZ5…,
 * the one Fixed v2.1 names. Its pool code is vendor/blend-v2/pool.wasm (pool_hash a41fc53d…), as at the v2 factory CDSYOAVX… of vendor/README.md, whose
 * backstop's LP token holds 11 BLND and 0.02 USDC (same census file), so no pool there can ever reach the threshold. */
export const BLEND = {
  factory: "CACUXRNBUFV7BFPKUDLVJFQI6H7EHHNSJPOFJSCWJCYUUYMORM6C63AL",
  backstop: "CCS4AZ5ORM6VLLPJTJUFRNXWBMHOO3L5WHHRPL2ZMILE35ZDMQFHOQMJ",
  lp: "CASYAKK3SHDN6S2E6IUOBVRXT3KKPVQCVQO4GNBDTVE6XZQQMW4UMIHE",
  blnd: "CD25MNVTZDL4Y3XBCPCJXGXATV5WUHHOWMYFF4YBEGU5FCPGMYTVG5JY",
  usdc: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
  xlm: "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA",
  factoryWasm: "vendor/blend-v2/pool_factory.wasm",
  poolWasm: "vendor/blend-v2/pool.wasm",
};
const SOURCE_STATUS = "https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/status.rs";
const SOURCE_THRESHOLD = "https://github.com/blend-capital/blend-contracts-v2/blob/main/backstop/src/backstop/pool.rs";
const SOURCE_ACTIONS = "https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/pool.rs";

/** Blend's backstop rule, in its own integer steps (backstop/src/backstop/pool.rs, load_pool_backstop_data and is_pool_above_threshold):
 * the pool's LP tokens count as BLND and USDC at the LP's share of each, floored to whole tokens, and BLND^4 * USDC has to reach 100k^5. */
export function meetsThreshold(tokens: bigint, supply: bigint, blnd: bigint, usdc: bigint): boolean {
  const S = 10_000_000n,
    perBlnd = (blnd * S) / supply,
    perUsdc = (usdc * S) / supply;
  const b = (tokens * perBlnd) / S / S,
    u = (tokens * perUsdc) / S / S;
  return b ** 4n * u >= 10n ** 25n;
}
/** The fewest LP tokens, in stroops, that meet the rule. Undefined if even 10^30 tokens don't. */
export function minBackstop(supply: bigint, blnd: bigint, usdc: bigint): bigint | undefined {
  let lo = 0n,
    hi = 10n ** 37n;
  if (!meetsThreshold(hi, supply, blnd, usdc)) return undefined;
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if (meetsThreshold(mid, supply, blnd, usdc)) hi = mid;
    else lo = mid;
  }
  return hi;
}
/** Blend's own spot price of one LP token in USDC, without fees or slippage: the LP is 20% USDC, so five times its USDC per token. In stroops of USDC. */
export const lpSpotCost = (tokens: bigint, supply: bigint, usdc: bigint) =>
  (tokens * ((usdc * 10_000_000n) / supply) * 5n) / 10_000_000n;

/** A fee read from a transaction we sent on testnet: what it was charged for its resources, of that the rent, and the hash. */
interface Measured {
  resource: bigint;
  rent: bigint;
  hash: string;
}
function measured(record: string, what: string): Measured {
  const rec = JSON.parse(readFileSync(join(ROOT, "deployments", record), "utf8")) as {
    transactions: { what: string; hash: string }[];
  };
  const hash = rec.transactions.find((t) => t.what === what)?.hash;
  const e = hash && loadEvidence(join(ROOT, "deployments", "evidence")).get(hash);
  if (!e) throw new Error(`no saved testnet transaction "${what}" in deployments/${record}`);
  const v1 = JSON.parse(
    JSON.stringify(xdr.TransactionMeta.fromXDR(e.resultMetaXdr, "base64"), (_k, v) =>
      typeof v === "bigint" ? v.toString() : v,
    ),
  ).v4.soroban_meta.ext.v1;
  return {
    resource: BigInt(v1.total_non_refundable_resource_fee_charged) + BigInt(v1.total_refundable_resource_fee_charged),
    rent: BigInt(v1.rent_fee_charged),
    hash,
  };
}

// ---------------------------------------------------------------- the rounds: which call waits for which, checked by scripts/mainnet-prepare.test.ts
export const L = {
  uploadEngine: "upload the policy engine code",
  uploadLock: "upload lock v3 code",
  engine: "create your policy engine",
  lockA: "create your lock",
  deploy: "deploy your tiny pool",
  lock: "create the lock",
  propose: "propose_admin on the pool",
  install: "install on the lock",
  queue: (x: string) => `queue_set_reserve for ${x} on the pool`,
  reserve: (x: string) => `set_reserve for ${x} on the pool`,
  policy: (x: string) => `set_policy for ${x} on the policy engine`,
  rule: (x: string) => `set_rule for ${x} on the lock`,
};
/** What each call needs on the network before it can be simulated. Option B leaves out part A's lock that names no pool. */
export function after(b: boolean, symbols: string[]): Record<string, string[]> {
  const a: Record<string, string[]> = { [L.uploadEngine]: [], [L.uploadLock]: [], [L.engine]: [L.uploadEngine] };
  if (!b) return { ...a, [L.lockA]: [L.uploadLock] };
  const deps: Record<string, string[]> = { ...a, [L.deploy]: [] };
  // Calls that add to the same list (the pool's reserves, the engine's assets of the pool, the lock's rules) go one asset a round: a simulation that
  // doesn't see the asset before it underprices the write, and the testnet rehearsal of 31 Dec 2026 failed on the ledger that way (budget exceeded).
  const prev = (i: number, f: (x: string) => string) => (i ? [f(symbols[i - 1])] : []);
  symbols.forEach((x, i) =>
    Object.assign(deps, { [L.queue(x)]: [L.deploy], [L.reserve(x)]: [L.queue(x), ...prev(i, L.reserve)] }),
  );
  deps[L.lock] = [L.uploadLock, L.engine, L.deploy];
  symbols.forEach((x, i) =>
    Object.assign(deps, {
      [L.policy(x)]: [L.engine, L.deploy, ...prev(i, L.policy)],
      [L.rule(x)]: [L.lock, ...prev(i, L.rule)],
    }),
  );
  // The pool is offered to the lock only once its assets are in, and taken only once every rule is set.
  deps[L.propose] = [L.lock, ...symbols.map(L.reserve)];
  deps[L.install] = [L.propose, ...symbols.flatMap((x) => [L.policy(x), L.rule(x)])];
  return deps;
}
/** The calls that can be written now: not on the network yet, and everything they need is. */
export const ready = (deps: Record<string, string[]>, done: Set<string>) =>
  Object.keys(deps).filter((k) => !done.has(k) && deps[k].every((d) => done.has(d)));

interface Tx {
  part: "A" | "B";
  label: string;
  what: string;
  op: xdr.Operation;
  state?: "live" | "archived" | "missing";
  done: boolean;
  why?: string;
  record?: [string, string];
}
interface Prepared {
  part: "A" | "B";
  label: string;
  what: string;
  exact: boolean;
  fee: bigint;
  restore?: bigint;
  rent?: bigint;
  reserve: bigint;
  file?: string;
  note?: string;
}

async function main() {
  const { values: o } = parseArgs({
    options: {
      source: { type: "string" },
      out: { type: "string", default: "mainnet-prepared" },
      pool: { type: "string" },
      option: { type: "string", default: "a" },
      network: { type: "string", default: "mainnet" },
      "stand-ins": { type: "string", default: "deployments/testnet-test-pool.json" },
    },
  });
  if (
    !o.source ||
    !/^G[A-Z2-7]{55}$/.test(o.source) ||
    !["a", "b"].includes(o.option!) ||
    !["mainnet", "testnet"].includes(o.network!)
  )
    throw new Error(
      "usage: node scripts/mainnet-prepare.ts --source <G… your account> [--out <dir>] [--pool <C… a pool of your own> | --option b] [--network testnet [--stand-ins <file>]]",
    );
  if (o.pool && !/^C[A-Z2-7]{55}$/.test(o.pool)) throw new Error(`--pool ${o.pool}: a contract address, C…`);
  if (o.pool && o.option === "b") throw new Error("--option b opens a pool of its own, so it takes no --pool");
  const B = o.option === "b",
    MAIN = o.network === "mainnet";
  const PASS = MAIN ? PUBLIC : TESTNET,
    RPC = MAIN ? MAINNET_RPC : TESTNET_RPC,
    NAME = MAIN ? "the main network" : "the test network";
  const source = o.source,
    pool = o.pool ?? source,
    out = resolve(ROOT, o.out!);
  const wasm = Object.fromEntries(
    Object.entries(CODE).map(([k, c]) => {
      const bytes = readFileSync(join(ROOT, c.file));
      if (createHash("sha256").update(bytes).digest("hex") !== c.sha256)
        throw new Error(`${c.file} is not the file whose sha256 is ${c.sha256}`);
      return [k, bytes];
    }),
  ) as Record<keyof typeof CODE, Buffer>;

  const net = read(RPC),
    test = read(TESTNET_RPC);
  const [{ passphrase }, latest] = await Promise.all([net.getNetwork(), net.getLatestLedger()]);
  if (passphrase !== PASS) throw new Error(`${RPC} is not ${NAME}: ${passphrase}`);
  const a = await net.getAccountEntry(source).catch(() => {
    throw new Error(`${source} doesn't exist on ${NAME}. Fund it first`);
  });
  const balance = BigInt(a.balance),
    seq = BigInt(a.seqNum),
    subs = a.numSubEntries;
  const free = spendable(balance, subs, a.ext.type === "v1" ? BigInt(a.ext.v1.liabilities.selling) : 0n);
  const stats = await net.getFeeStats();
  // The inclusion fee bids for a place in the ledger; 90% of recent Soroban transactions paid this or less, and never below the minimum of 100 stroops.
  const inclusion = [100n, BigInt(stats.sorobanInclusionFee.p90)].reduce((x, y) => (y > x ? y : x));
  const build = (op: xdr.Operation, passphrase: string, s: bigint) =>
    new TransactionBuilder(
      { accountId: () => source, sequenceNumber: () => String(s), incrementSequenceNumber() {} } as never,
      { fee: String(inclusion), networkPassphrase: passphrase },
    )
      .addOperation(op)
      .setTimeout(0)
      .build();
  const simulate = (op: xdr.Operation) => net.simulateTransaction(build(op, PASS, seq));
  const view = async (id: string, fn: string, args: xdr.ScVal[] = []) => {
    const sim = await simulate(Operation.invokeContractFunction({ contract: id, function: fn, args }));
    if (rpc.Api.isSimulationError(sim)) throw new Error(`${fn} on ${id}: ${sim.error.split("\n")[0]}`);
    return scValToNative(sim.result!.retval);
  };
  /** A view that may not answer yet, because the contract or the entry isn't there: undefined then. */
  const peek = (id: string, fn: string, args: xdr.ScVal[] = []) => view(id, fn, args).catch(() => undefined);

  const engine = deployedAt(source, salt(`firebreak policy engine for ${pool}`), PASS),
    lock = deployedAt(source, salt(`firebreak lock v3 for ${pool}`), PASS);
  const create = (code: Buffer, label: string, args: Record<string, unknown>) =>
    Operation.createCustomContract({
      address: new Address(source),
      wasmHash: createHash("sha256").update(code).digest(),
      salt: salt(label),
      constructorArgs: contract.Spec.fromWasm(code).funcArgsToScVals("__constructor", args),
    });
  const [code, made] = await Promise.all([
    Promise.all((["engine", "lock"] as const).map((k) => where(net, codeKey(CODE[k].sha256)))),
    Promise.all([engine, lock].map((id) => where(net, instanceKey(id)))),
  ]);
  const plan: Tx[] = [
    {
      part: "A",
      label: L.uploadEngine,
      what: `${CODE.engine.file}, sha256 ${CODE.engine.sha256.slice(0, 8)}…: the code of the engine that judges prices. Once for every pool on the network`,
      op: Operation.uploadContractWasm({ wasm: wasm.engine }),
      state: code[0],
      done: code[0] === "live",
    },
    {
      part: "A",
      label: L.uploadLock,
      what: `${CODE.lock.file}, sha256 ${CODE.lock.sha256.slice(0, 8)}…: the code of the lock. Once for every pool on the network`,
      op: Operation.uploadContractWasm({ wasm: wasm.lock }),
      state: code[1],
      done: code[1] === "live",
    },
    {
      part: "A",
      label: L.engine,
      what: `${engine}, with you as its dao and guardian. It has no power over any pool`,
      op: create(wasm.engine, `firebreak policy engine for ${pool}`, { dao: source, guardian: source }),
      state: made[0],
      done: made[0] === "live",
      why: "the policy engine code",
    },
  ];
  if (!B)
    plan.push({
      part: "A",
      label: L.lockA,
      what: `${lock}, owned by you, its engine the one above, its pool ${pool === source ? "your own account, so it can never be installed" : pool}. It does nothing until install`,
      op: create(wasm.lock, `firebreak lock v3 for ${pool}`, { owner: source, pool, engine }),
      state: made[1],
      done: made[1] === "live",
      why: "the lock code",
    });

  let tiny = "",
    oracle = "",
    lockB = "",
    symbols: string[] = [];
  if (B) {
    // ---------------------------------------------------------------- option B: a tiny Blend pool of your own, with the lock on it
    const ex = JSON.parse(readFileSync(EXAMPLE, "utf8")) as Settings;
    let s: Settings = {
      ...ex,
      owner: source,
      pool: { ...ex.pool, name: "Firebreak tiny XLM USDC" },
      assets: ex.assets.filter((x) => x.symbol === "XLM" || x.symbol === "USDC"),
      insurance: { ...ex.insurance, from: source },
    };
    if (MAIN && s.pool_factory !== BLEND.factory)
      throw new Error(`examples/new-pool.json names the factory ${s.pool_factory}, not ${BLEND.factory}`);
    if (!MAIN) {
      // The test network's stand-ins, as new-pool.ts uses them: our copy of Blend's factory with Blend's own pool code, three test price sources, test money.
      const c = JSON.parse(readFileSync(resolve(ROOT, o["stand-ins"]!), "utf8")).contracts as Record<string, string>;
      const token: Record<string, string> = { XLM: c.xlm, USDC: c.usdc },
        further = [c.second_price_source, c.third_price_source];
      s = {
        ...s,
        pool_factory: c.pool_factory,
        pool: { ...s.pool, oracle: c.price_source },
        insurance: { ...s.insurance, fund: c.insurance_fund },
        assets: s.assets.map((x) => ({
          ...x,
          token: token[x.symbol],
          second_prices: x.second_prices.map(({ max_age }, i) => ({
            source: { Sep40: [further[i], { Stellar: token[x.symbol] }] },
            max_age,
          })),
        })),
      };
    }
    oracle = s.pool.oracle;
    symbols = s.assets.map((x) => x.symbol);
    const spec = {
      factory: contract.Spec.fromWasm(readFileSync(join(ROOT, BLEND.factoryWasm))),
      pool: contract.Spec.fromWasm(readFileSync(join(ROOT, BLEND.poolWasm))),
      engine: contract.Spec.fromWasm(wasm.engine),
      door: contract.Spec.fromWasm(wasm.lock),
    };
    const poolSalt = salt(`firebreak tiny pool for ${source}`);
    const deploy = Operation.invokeContractFunction({
      contract: s.pool_factory,
      function: "deploy",
      args: spec.factory.funcArgsToScVals("deploy", {
        admin: source,
        name: s.pool.name,
        salt: poolSalt,
        oracle: s.pool.oracle,
        backstop_take_rate: s.pool.backstop_take_rate,
        max_positions: s.pool.max_positions,
        min_collateral: BigInt(s.pool.min_collateral),
      }),
    });
    tiny = poolAt(s.pool_factory, poolSalt, source, PASS);
    lockB = deployedAt(source, salt(`firebreak lock v3 for ${tiny}`), PASS);
    const [poolState, lockState] = await Promise.all([where(net, instanceKey(tiny)), where(net, instanceKey(lockB))]);
    // What is on the network already, read from the pool, the engine and the lock themselves
    const addr = (id: string) => new Address(id).toScVal();
    const list = poolState === "live" ? (((await peek(tiny, "get_reserve_list")) as string[] | undefined) ?? []) : [];
    const admin = poolState === "live" ? await peek(tiny, "get_admin") : undefined;
    const done = new Set<string>();
    for (const x of s.assets) {
      if (list.includes(x.token)) done.add(L.queue(x.symbol)).add(L.reserve(x.symbol));
      // Queued but not yet added: set_reserve would go through now
      else if (
        poolState === "live" &&
        !rpc.Api.isSimulationError(
          await simulate(
            Operation.invokeContractFunction({ contract: tiny, function: "set_reserve", args: [addr(x.token)] }),
          ),
        )
      )
        done.add(L.queue(x.symbol));
      if (made[0] === "live" && poolState === "live" && (await peek(engine, "policy", [addr(tiny), addr(x.token)])))
        done.add(L.policy(x.symbol));
      if (lockState === "live" && (await peek(lockB, "rule", [addr(x.token)]))) done.add(L.rule(x.symbol));
    }
    if (admin === lockB) done.add(L.propose).add(L.install);
    else if (poolState === "live" && (await proposed(net, tiny)) === lockB) done.add(L.propose);
    const at = { pool: tiny, engine, door: lockB } as Record<string, string>;
    // The testnet runs of the same calls on the same pool code: scripts/test-pool.ts and scripts/install-lock.ts on 29 Dec 2026, saved in deployments/evidence.
    // Their lock was the build before v3 (firebreak_door_worst_price.wasm); v3's own create is simulated on testnet instead.
    const RECORDS: Record<string, [string, string]> = {
      "queue_set_reserve XLM": ["testnet-test-pool.json", "announce XLM with the example's loan rules"],
      "set_reserve XLM": ["testnet-test-pool.json", "add XLM"],
      "queue_set_reserve USDC": ["testnet-test-pool.json", "announce USDC with the example's loan rules"],
      "set_reserve USDC": ["testnet-test-pool.json", "add USDC"],
      "set_policy XLM": ["testnet-install-lock.json", "5. set_policy for XLM on the policy engine"],
      "set_rule XLM": ["testnet-install-lock.json", "6. set_rule for XLM on the door"],
      "set_policy USDC": ["testnet-install-lock.json", "7. set_policy for sUSDC on the policy engine"],
      "set_rule USDC": ["testnet-install-lock.json", "8. set_rule for sUSDC on the door"],
      "propose_admin ": ["testnet-install-lock.json", "9. propose_admin on the pool"],
      "install ": ["testnet-install-lock.json", "10. install on the door"],
    };
    plan.push({
      part: "B",
      label: L.deploy,
      what: `${tiny} on Blend's v2.1 factory ${s.pool_factory}, you its admin, its price ${MAIN ? "Reflector's feed of the Stellar exchange " : "the test price source "}${s.pool.oracle}. It starts in Setup`,
      op: deploy,
      state: poolState,
      done: poolState === "live",
      record: ["testnet-test-pool.json", "create the pool on Blend's factory"],
    });
    for (const st of ownerCalls(s, { salt: poolSalt, pool: tiny, engine, door: lockB })) {
      if (st.call === "upload" || st.call === "deploy" || (st.on === "engine" && st.call === "create")) continue; // the uploads and the engine are part A's
      if (st.who === "insurer") break; // the backstop deposit and the status calls come after, in the answer below
      const label = `${title(st)}`.replace("the door", "the lock");
      const op =
        st.call === "create"
          ? create(wasm.lock, `firebreak lock v3 for ${tiny}`, st.args)
          : Operation.invokeContractFunction({
              contract: at[st.on],
              function: st.call,
              args: spec[st.on as "pool" | "engine" | "door"].funcArgsToScVals(st.call, st.args),
            });
      plan.push({
        part: "B",
        label,
        what: st.what.replaceAll("door", "lock"),
        op,
        ...(st.call === "create" && { state: lockState }),
        done: st.call === "create" ? lockState === "live" : done.has(label),
        why: "the calls before it",
        record: st.call === "create" ? undefined : RECORDS[`${st.call} ${st.asset ?? ""}`],
      });
    }
  }
  const deps = after(B, symbols);
  const labels = plan.map((t) => t.label).sort(),
    named = Object.keys(deps).sort();
  if (labels.join() !== named.join())
    throw new Error(`the plan's calls ${labels.join(", ")} are not those of the rounds ${named.join(", ")}`);
  const doneNow = new Set(plan.filter((t) => t.done).map((t) => t.label)),
    now = new Set(ready(deps, doneNow));

  console.log(`Prepared for ${NAME} at ledger ${latest.sequence}, as ${source}. Nothing is signed or sent.
Balance ${xlm(balance)} XLM, of which ${xlm(free)} can be spent (${2 + subs} entries hold ${xlm(BigInt(2 + subs) * BASE_RESERVE)} in reserve). Sequence ${seq}.
Inclusion fee ${inclusion} stroops a transaction (the 90th percentile of recent Soroban fees, at least 100). RPC: ${RPC}\n`);
  mkdirSync(out, { recursive: true });
  for (const f of readdirSync(out)) if (f.endsWith(".xdr")) rmSync(join(out, f)); // the last run's transactions only, so --out can never wipe a folder
  if (B && doneNow.has(L.install)) {
    const { min_collateral } = (await view(tiny, "get_config")) as { min_collateral: bigint };
    console.log(
      `done: the pool's admin is the lock. Pool ${tiny}, lock ${lockB}, engine ${engine}, min_collateral ${min_collateral}. Nothing more to sign.`,
    );
    return;
  }
  const rows: Prepared[] = [];
  let next = seq;
  for (const [i, t] of plan.entries()) {
    if (t.done) {
      console.log(`${t.part}${i + 1}. ${t.label}: on the network already, skipped`);
      continue;
    }
    if (t.state === "archived" && t.label.startsWith("upload"))
      console.log(`${t.label}: the code is archived on the network; this upload restores it`);
    const file = join(out, `${next - seq + 1n}-${t.label.replaceAll(/[^a-zA-Z0-9]+/g, "-")}.xdr`);
    // Simulated, and written, only if everything it needs is on the network already. The ones that wait for others get no sequence number yet.
    if (now.has(t.label)) {
      const tx = build(t.op, PASS, next),
        sim = await net.simulateTransaction(tx);
      if (rpc.Api.isSimulationError(sim))
        throw new Error(`${t.label}: ${NAME} refuses it: ${sim.error.split("\n")[0]}`);
      if (t.label === L.deploy && scValToNative(sim.result!.retval) !== tiny)
        throw new Error(
          `Blend's factory would put the pool at ${scValToNative(sim.result!.retval)}, not at ${tiny} where poolAt says`,
        );
      writeFileSync(file, rpc.assembleTransaction(tx, sim).build().toXDR() + "\n");
      const restore = rpc.Api.isSimulationRestore(sim) ? BigInt(sim.restorePreamble.minResourceFee) : undefined;
      const m = MAIN && t.record && measured(...t.record);
      const note = [
        restore === undefined ? "" : "an entry it reads is archived: a restore transaction has to go first.",
        m
          ? `For comparison, the same call on testnet was charged ${xlm(m.resource)} for resources (${t.record![0]}, tx ${m.hash.slice(0, 8)}…).`
          : "",
      ]
        .filter(Boolean)
        .join(" ");
      rows.push({
        part: t.part,
        label: t.label,
        what: t.what,
        exact: true,
        fee: maxFee(inclusion, BigInt(sim.minResourceFee)),
        restore,
        reserve: 0n,
        file,
        note: note || undefined,
      });
      next++;
      continue;
    }
    const waits = `it needs ${deps[t.label].filter((d) => !doneNow.has(d)).join(", ")} on ${NAME} first`;
    if (t.record) {
      const m = measured(...t.record);
      rows.push({
        part: t.part,
        label: t.label,
        what: t.what,
        exact: false,
        fee: maxFee(inclusion, m.resource),
        rent: m.rent,
        reserve: 0n,
        note: `estimate, a later round: ${waits}. The same call on the same code, sent on testnet in our run (${t.record[0]}, tx ${m.hash.slice(0, 8)}…), charged ${xlm(m.resource)} for resources, ${xlm(m.rent)} of it rent; plus this inclusion fee`,
      });
    } else {
      // The code it needs isn't there yet, so the network can't simulate it. Testnet has the same code: the same work there, priced with testnet's fees.
      const sim = await test
        .simulateTransaction(build(t.op, TESTNET, 0n))
        .catch((e: Error) => ({ error: e.message }) as never);
      rows.push({
        part: t.part,
        label: t.label,
        what: t.what,
        exact: false,
        fee: rpc.Api.isSimulationError(sim) ? 0n : maxFee(inclusion, BigInt(sim.minResourceFee)),
        reserve: 0n,
        note: `not written, a later round: ${waits}. ${rpc.Api.isSimulationError(sim) ? "No estimate: testnet refused the same call" : "Estimate from the same call simulated on testnet"}. Run this script again once that has landed`,
      });
    }
  }

  console.log("\n#   what                                       fee XLM        reserve XLM  exact?");
  for (const [i, r] of rows.entries()) {
    console.log(
      `${(r.part + (i + 1)).padEnd(3)} ${r.label.padEnd(42)} ${xlm(r.fee).padStart(13)}  ${xlm(r.reserve).padStart(11)}  ${r.exact ? `exact, simulated on ${MAIN ? "mainnet" : "testnet"}, written` : "estimate"}`,
    );
    console.log(`    ${r.what}`);
    if (r.restore !== undefined) console.log(`    + restore first: ${xlm(r.restore)} XLM`);
    if (r.note) console.log(`    ${r.note}`);
  }
  const sum = (part?: "A" | "B") => {
    const p = rows.filter((r) => !part || r.part === part),
      all = total(p),
      exact = total(p.filter((r) => r.exact));
    return `${xlm(all)} XLM: ${xlm(exact)} exact, ${xlm(all - exact)} estimated`;
  };
  const all = total(rows);
  console.log(`\n${B ? `Part A ${sum("A")}. Part B ${sum("B")}.\n` : ""}Left to do: ${sum()}. ${all <= free ? "The account can pay it" : `The account can spend ${xlm(free)}: short by ${xlm(all - free)}`}.
The fees are the most each transaction can be charged; the network refunds the rent and event fees it didn't use. The resource fee holds the rent for each new entry's first lifetime on the network; mainnet's simulation doesn't split it out, testnet's saved results do.${rows.some((r) => r.rent !== undefined) ? " Those testnet figures are what was charged after the refund, mainnet's the most before it: for the pool deploy mainnet asks about twice what testnet charged, so read those estimates as up to twice as high." : ""} No account reserve changes: contract code and data are not subentries of an account.
Contract storage has to be extended later to stay live (scripts/keep-v3-fresh.ts does it for testnet; docs/ADOPT.md puts it at 230 XLM a year).`);

  const written = rows.filter((r) => r.file);
  if (written.length) {
    console.log(
      `\nSign and send each, in this order, with the official stellar CLI and your own key (replace <your key alias>). Each needs the one before it to have landed: the sequence numbers follow on from ${seq}.`,
    );
    for (const r of written)
      console.log(
        `stellar tx sign --sign-with-key <your key alias> --network-passphrase "${PASS}" --rpc-url ${RPC} < ${r.file!.replace(ROOT + "\\", "").replaceAll("\\", "/")} | stellar tx send --network-passphrase "${PASS}" --rpc-url ${RPC}`,
      );
    console.log(
      `Unsigned transactions written to ${out}. They expire with the sequence number: if the account sends anything else first, run this again.${rows.length > written.length ? `\nThen run this same command again: ${rows.length - written.length} more wait for these to land.` : ""}`,
    );
  } else if (!B) console.log("\ndone: the engine and the lock are on the network. Nothing more to sign.");
  if (o.pool)
    console.log(
      `\nInstalling it on ${o.pool}, your own pool, would add (docs/ADOPT.md): set_policy on the engine and set_rule on the lock for each asset, propose_admin on the pool, install on the lock. None of them can be simulated before the lock exists; our install on a test pool took 0.21 test XLM for 8 transactions. scripts/install-lock.ts builds them, on testnet only.`,
    );
  if (B && !MAIN)
    console.log(
      "\nOn the test network the backstop deposit and the loans are the rehearsal's: scripts/mainnet-rehearsal.ts.",
    );
  if (B && MAIN) {
    // ---------------------------------------------------------------- what the tiny pool can show without a backstop: read from mainnet now
    const [supply, blnd, usdc, decimals, xlmPrice] = (await Promise.all([
      view(BLEND.lp, "get_total_supply"),
      view(BLEND.lp, "get_balance", [new Address(BLEND.blnd).toScVal()]),
      view(BLEND.lp, "get_balance", [new Address(BLEND.usdc).toScVal()]),
      view(oracle, "decimals"),
      view(oracle, "lastprice", [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), new Address(BLEND.xlm).toScVal()])]),
    ]).then((r) => r.map((v) => (typeof v === "object" && v ? v : BigInt(v))))) as [
      bigint,
      bigint,
      bigint,
      bigint,
      { price: bigint; timestamp: bigint },
    ];
    const need = minBackstop(supply, blnd, usdc),
      cost = need === undefined ? undefined : lpSpotCost(need, supply, usdc);
    const usdPerXlm = Number(xlmPrice.price) / 10 ** Number(decimals);
    console.log(`\nCan the tiny pool lend without a backstop? No.
Blend v2 lends only when the pool's status is Active (0 or 1): every status above 1 refuses a borrow, and above 3 a deposit too (require_action_allowed, ${SOURCE_ACTIONS}).
A new pool starts in Setup (6). The admin may set 2, 3 or 4 at any time, but 0 only if the backstop threshold is met, and update_status gives 1 only then too; without it the pool stays On Ice (3) (${SOURCE_STATUS}).
The threshold: the pool's backstop LP tokens, counted as the BLND and USDC they hold and floored to whole tokens, must reach BLND^4 x USDC >= 100,000^5 (${SOURCE_THRESHOLD}).
At ledger ${latest.sequence} the LP token ${BLEND.lp} of backstop ${BLEND.backstop} holds ${xlm(blnd)} BLND and ${xlm(usdc)} USDC for ${xlm(supply)} tokens.
So the least backstop deposit is ${need === undefined ? "more than can exist" : `${xlm(need)} LP tokens`}${cost === undefined ? "" : `, about ${xlm(cost)} USDC at Blend's own spot price of the LP (no fees, no slippage; an estimate), about ${(Number(cost) / 1e7 / usdPerXlm).toFixed(0)} XLM at Reflector's ${usdPerXlm.toFixed(4)} USD an XLM, taking 1 USDC as 1 USD`}.
That deposit comes after these transactions: buy BLND and USDC, join the LP, deposit on the backstop for this pool, then set_status 3 on the lock and update_status on the pool (examples/new-pool.json has 500 tokens in its plan). These are not prepared here.
Without it, this pool can show on mainnet: the lock created naming a real Blend pool, its rules set, the hand-over (propose_admin, install), the pool closed to loans that skip the lock, give_back, and, after set_status 3, deposits and withdrawals. Not a loan: Blend itself refuses every borrow in On Ice, before the lock is asked.
With the backstop met: an honest borrow through the lock answers Done. A refusal can't use a false price on mainnet; ours is Reflector's and can't be faked. A realistic one is a price older than the owner allows: a second source with a short max_age (Chainlink's XLM price moves only every 0.5% or once a day, eval/second-sources/README.md) gives Refused(XLM, NoSecondSource) whenever it is older. A borrow over the hourly ceiling fails with OverCeiling rather than Refused.`);
  }
}
if (import.meta.filename === resolve(process.argv[1] ?? "")) await main();
