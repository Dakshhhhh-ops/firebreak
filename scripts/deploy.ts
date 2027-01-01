// Run through scripts/deploy-testnet.sh. Every step is recorded in deployments/testnet.json and skipped on the next run.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import {
  Asset,
  Chain,
  Operation,
  POOL_STATUS,
  PASSPHRASE,
  RequestType,
  SorobanDataBuilder,
  TESTNET_BID,
  TESTNET_HORIZON,
  TransactionBuilder,
  contract,
  deployOp,
  rpc,
  scValToNative,
  sha256,
  stellarAsset,
  xdr,
  type Args,
} from "../packages/sdk/src/index.ts";
import {
  DEPLOYMENTS,
  EVIDENCE,
  FIXED_V2,
  RECORD,
  ROLES,
  ROOT,
  SIGNERS,
  STATUS_ADMIN_SHA256,
  THRESHOLD,
  chainTime,
  fund,
  keep,
  loadKeys,
  loadRecord,
  multisigSend,
  policyFor,
  saveRecord,
  type ContractEntry,
  type Role,
} from "./lib.ts";

const UNIT = 10_000_000n; // 7 decimals, all test tokens
export const PRICE = 10n ** 14n; // the feed uses 14 decimals, like Reflector
const wasmFile = (p: string) => readFileSync(p.startsWith("vendor/") ? join(ROOT, p) : join(DEPLOYMENTS, "wasm", p));

// Blend files must be these exact builds: the pool, factory and backstop are the mainnet ones in vendor/.
const WASM: Record<string, { path: string; sha256: string }> = {
  comet: { path: "comet.wasm", sha256: "8abc28913035c07411ed5d134e6bfeab4723d97ddd4d1a22a0605d35c94d1a36" },
  emitter: { path: "emitter.wasm", sha256: "438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89" },
  backstop: {
    path: "vendor/blend-v2/backstop.wasm",
    sha256: "c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2",
  },
  pool_factory: {
    path: "vendor/blend-v2/pool_factory.wasm",
    sha256: "31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9",
  },
  pool: {
    path: "vendor/blend-v2/pool.wasm",
    sha256: "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e",
  },
  status_admin: { path: "vendor/pool-status-admin/pool_status_admin.wasm", sha256: STATUS_ADMIN_SHA256 },
  token: { path: "token.wasm", sha256: "bd9235029d8d9f74041175288d05dee60a2307eda6f895be59c995279848afef" },
};

// Built from contracts/ by deploy-testnet.sh, so their hashes are read from the files, not pinned here.
for (const [name, file] of [
  ["guardian", "firebreak_guardian"],
  ["policy_engine", "firebreak_policy"],
  ["feed", "thin_market_oracle"],
]) {
  const path = `${file}.wasm`;
  WASM[name] = { path, sha256: sha256(wasmFile(path)) };
}

const chain = new Chain();
await chain.assertTestnet();
const keys = loadKeys();
const pub = (r: Role) => keys[r].publicKey();

// Testnet once quoted 3,868 XLM for one upload. Ask for all of them before anything is sent or moved.
const MAX_UPLOAD_XLM = 100;
console.log("quoted upload fees");
let absurd = false;
for (const [name, { path }] of Object.entries(WASM)) {
  const op = Operation.uploadContractWasm({ wasm: wasmFile(path) });
  const { minResourceFee } = await chain.simulate(await chain.build(pub("deployer"), op, "0"), `quote ${name}`);
  const xlm = Number(minResourceFee) / 1e7;
  console.log(`  ${name.padEnd(34)} ${xlm.toFixed(2)} XLM`);
  absurd ||= !(xlm <= MAX_UPLOAD_XLM);
}
if (absurd) throw new Error(`an upload costs more than ${MAX_UPLOAD_XLM} XLM, so nothing was sent; try again later`);
if (process.argv.includes("--quote")) process.exit();

if (process.argv.includes("--fresh") && existsSync(RECORD)) {
  const dir = join(DEPLOYMENTS, "archive", new Date().toISOString().replace(/[:.]/g, "-"));
  mkdirSync(dir, { recursive: true });
  renameSync(RECORD, join(dir, "testnet.json"));
  if (existsSync(EVIDENCE)) renameSync(EVIDENCE, join(dir, "evidence"));
  console.log(`previous record moved to ${dir}`);
}
const rec = loadRecord() ?? {
  network: "testnet" as const,
  passphrase: PASSPHRASE,
  salt: randomBytes(16).toString("hex"),
  accounts: Object.fromEntries(ROLES.map((r) => [r, pub(r)])),
  contracts: {},
  transactions: {},
};
for (const r of ROLES)
  if ((rec.accounts[r] ??= pub(r)) !== pub(r))
    throw new Error(`the ${r} key is not the one in ${RECORD}; restore the key file or use --fresh`);
const first = Object.values(rec.contracts).find((c) => c.wasm_sha256);
if (first && (await chain.wasmHash(first.id)) === null)
  throw new Error(`${first.id} is gone, so testnet was probably reset; run again with --fresh`);

for (const [n, wasm] of [
  ["guardian", "guardian"],
  ["policy_engine", "policy_engine"],
  ["test_feed", "feed"],
])
  if (rec.contracts[n] && rec.contracts[n].wasm_sha256 !== WASM[wasm].sha256)
    throw new Error(`the ${n} WASM changed since it was deployed; add --fresh`);

/** "pool" is the main pool, "sandbox.pool" the sandbox's, "status_admin.pool" the one behind a multisig. */
const slot = (name: string): [Record<string, ContractEntry>, string] => {
  const [where, inner] = name.split(".");
  return inner ? [rec[where as "sandbox" | "status_admin" | "twins"]!.contracts, inner] : [rec.contracts, name];
};
const has = (name: string) => slot(name)[1] in slot(name)[0];
const id = (name: string) => slot(name)[0][slot(name)[1]].id;
function place(name: string, entry: ContractEntry): void {
  slot(name)[0][slot(name)[1]] = entry;
  saveRecord(rec);
  console.log(`  ${name.padEnd(34)} ${entry.id}`);
}
const saltFor = (name: string) => Buffer.from(sha256(Buffer.from(`${rec.salt}/${name}`)), "hex");

async function step(name: string, run: () => Promise<Awaited<ReturnType<Chain["submit"]>>>, note?: string) {
  if (rec.transactions[name]) return;
  const sent = await run();
  rec.transactions[name] = keep(sent, note);
  saveRecord(rec);
  console.log(`  ${name.padEnd(34)} ${sent.hash}`);
}
const invoke = (step_: string, role: Role, contractName: string, fn: string, args: Args = {}, note?: string) =>
  step(step_, () => chain.invoke(keys[role], id(contractName), fn, args), note);

async function upload(name: string): Promise<void> {
  const wasm = wasmFile(WASM[name].path);
  if (sha256(wasm) !== WASM[name].sha256) throw new Error(`${WASM[name].path} is not the expected build`);
  await step(`upload_${name}`, () =>
    chain.send(keys.deployer, Operation.uploadContractWasm({ wasm }), `upload ${name}`),
  );
}
function constructorArgs(name: string, args: Args) {
  const spec = contract.Spec.fromWasm(wasmFile(WASM[name].path));
  return spec.funcs().some((f) => f.name.toString() === "__constructor")
    ? spec.funcArgsToScVals("__constructor", args)
    : [];
}
/** The ID a deploy will produce, from simulating it. The factory and the backstop each need the other's. */
async function predict(name: string, args: Args): Promise<string> {
  const op = deployOp(pub("deployer"), WASM[name].sha256, saltFor(name), constructorArgs(name, args));
  const sim = await chain.simulate(await chain.build(pub("deployer"), op), `predict ${name}`);
  return scValToNative(sim.result!.retval);
}
async function deploy(name: string, wasm: string, args: Args, note?: string): Promise<void> {
  if (has(name)) return;
  const sent = await chain.send(
    keys.deployer,
    deployOp(pub("deployer"), WASM[wasm].sha256, saltFor(name), constructorArgs(wasm, args)),
    `deploy ${name}`,
  );
  rec.transactions[`deploy_${name}`] = keep(sent);
  place(name, { id: String(sent.value), wasm_sha256: WASM[wasm].sha256, tx: sent.hash, ...(note && { note }) });
}

console.log("accounts");
for (const r of ROLES) await fund(chain, pub(r));

console.log("test tokens");
const TOKENS = { token_blnd: "tBLND", token_usdc: "tUSDC", token_ustry: "tUSTRY" };
for (const [name, code] of Object.entries(TOKENS)) {
  const asset = new Asset(code, pub("deployer"));
  if (!rec.contracts[name]) {
    const sac = asset.contractId(PASSPHRASE);
    // same key, new record: the token contract is still there from last time
    const exists = await chain.server.getContractInstance(sac).then(
      () => true,
      () => false,
    );
    const sent = exists
      ? null
      : await chain.send(keys.deployer, Operation.createStellarAssetContract({ asset }), `deploy ${code}`);
    if (sent) rec.transactions[`deploy_${name}`] = keep(sent);
    rec.contracts[name] = {
      id: sac,
      wasm_sha256: null,
      tx: sent?.hash ?? null,
      note: `Test token ${code}, issued by the deployer. Stellar Asset Contract, no WASM. Worth nothing.`,
    };
    saveRecord(rec);
  }
}
for (const [role, code, name, amount] of [
  ["supplier", "tUSDC", "token_usdc", 1_000_000n * UNIT],
  ["borrower", "tUSDC", "token_usdc", 1_000n * UNIT],
  ["borrower", "tUSTRY", "token_ustry", 10_000n * UNIT],
] as const) {
  await step(`trust_${code}_${role}`, async () => {
    const tx = await chain.build(pub(role), Operation.changeTrust({ asset: new Asset(code, pub("deployer")) }));
    tx.sign(keys[role]);
    return chain.submit(tx);
  });
  await invoke(`mint_${code}_${role}`, "deployer", name, "mint", { to: pub(role), amount });
}

console.log("Blend v2");
for (const n of Object.keys(WASM)) await upload(n);
await deploy("comet", "comet", {}, "BLND:USDC 80/20 pool whose LP token is the backstop token");
const tokens = [id("token_blnd"), id("token_usdc")];
// Far more than Blend needs, because sandbox visitors can create bad debt that is paid from the backstop: it must not matter.
const LP = 1_000_000_000n * UNIT; // per pool
const allow = 30_000_000_000n * UNIT;
const expiry = (await chain.server.getLatestLedger()).sequence + 17_280;
for (const t of ["token_blnd", "token_usdc"])
  await invoke(`approve_${t}_comet`, "deployer", t, "approve", {
    from: pub("deployer"),
    spender: id("comet"),
    amount: allow,
    live_until_ledger: expiry,
    expiration_ledger: expiry,
  });
await invoke("comet_init", "deployer", "comet", "init", {
  controller: pub("deployer"),
  tokens,
  weights: [8_000_000n, 2_000_000n],
  balances: [1_000n * UNIT, 25n * UNIT],
  swap_fee: 30_000n,
});
await invoke("comet_join", "deployer", "comet", "join_pool", {
  pool_amount_out: 2n * LP,
  max_amounts_in: [21n * LP, LP],
  user: pub("deployer"),
});

await deploy("emitter", "emitter", {});
const factoryArgs = (backstop: string) => ({
  pool_init_meta: { backstop, blnd_id: id("token_blnd"), pool_hash: Buffer.from(WASM.pool.sha256, "hex") },
});
const backstopArgs = (pool_factory: string) => ({
  backstop_token: id("comet"),
  emitter: id("emitter"),
  blnd_token: id("token_blnd"),
  usdc_token: id("token_usdc"),
  pool_factory,
  drop_list: [],
});
if (!rec.contracts.backstop) {
  const backstop = await predict("backstop", backstopArgs(id("comet")));
  await deploy("pool_factory", "pool_factory", factoryArgs(backstop));
  await deploy("backstop", "backstop", backstopArgs(id("pool_factory")));
  if (id("backstop") !== backstop)
    throw new Error(`backstop is ${id("backstop")}, but the factory was told ${backstop}`);
}
await invoke("emitter_initialize", "deployer", "emitter", "initialize", {
  blnd_token: id("token_blnd"),
  backstop: id("backstop"),
  backstop_token: id("comet"),
});

const RESOLUTION = 300;
const NORMAL = (1057n * PRICE) / 1000n; // 1.057, the last trade before the February incident
const BAD = (10_674n * PRICE) / 100n; // 106.74, the February print
const reserve = {
  decimals: 7,
  c_factor: 9_000_000,
  l_factor: 9_000_000,
  util: 5_000_000,
  max_util: 9_500_000,
  r_base: 5_000,
  r_one: 300_000,
  r_two: 2_000_000,
  r_three: 10_000_000,
  reactivity: 50,
  supply_cap: 10n ** 20n,
  enabled: true,
};
const submit = (role: Role, token: string, amount: bigint, request_type: number): Args => ({
  from: pub(role),
  spender: pub(role),
  to: pub(role),
  requests: [{ address: id(token), amount, request_type }],
});

/** A Blend pool on `feed` with two reserves and a funded backstop, Active, with `dao` as its admin. */
async function lendingPool(
  prefix: string,
  name: string,
  feed: string,
  reserves: [string, Partial<typeof reserve>][],
  lp = LP,
): Promise<void> {
  const pool = `${prefix}pool`;
  if (!has(pool)) {
    const sent = await chain.invoke(keys.dao, id("pool_factory"), "deploy", {
      admin: pub("dao"),
      name,
      salt: saltFor(pool),
      oracle: id(feed),
      backstop_take_rate: 1_000_000,
      max_positions: 4,
      min_collateral: 0n,
    });
    rec.transactions[`deploy_${pool}`] = keep(sent);
    place(pool, {
      id: String(sent.value),
      wasm_sha256: WASM.pool.sha256,
      tx: sent.hash,
      note: "Real Blend v2 pool WASM, deployed by our own copy of the Blend factory",
    });
  }
  for (const [index, [token, factors]] of reserves.entries()) {
    const what = token.startsWith(prefix) ? token : prefix + token;
    await invoke(`queue_reserve_${what}`, "dao", pool, "queue_set_reserve", {
      asset: id(token),
      metadata: { ...reserve, ...factors, index },
    });
    await invoke(`set_reserve_${what}`, "dao", pool, "set_reserve", { asset: id(token) });
  }
  await invoke(`${prefix}backstop_deposit`, "deployer", "backstop", "deposit", {
    from: pub("deployer"),
    pool_address: id(pool),
    amount: lp,
  });
  await invoke(`${prefix}pool_set_on_ice`, "dao", pool, "set_status", { pool_status: 3 }, "leaves Setup");
  await invoke(
    `${prefix}pool_update_status`,
    "dao",
    pool,
    "update_status",
    {},
    "Blend checks the backstop and sets Active",
  );
}

/** A guardian and an engine, and the pool handed over to them. */
async function firebreak(prefix: string): Promise<void> {
  const [pool, guardian, engine] = [`${prefix}pool`, `${prefix}guardian`, `${prefix}policy_engine`];
  await deploy(
    guardian,
    "guardian",
    { dao: pub("dao"), policy_engine: undefined },
    "Admin of the pool. The DAO on testnet is a plain account, not a governor.",
  );
  await deploy(engine, "policy_engine", { dao: pub("dao"), guardian: id(guardian) });
  await invoke(`${prefix}guardian_set_engine`, "dao", guardian, "set_policy_engine", { engine: id(engine) });
  await invoke(`${prefix}guardian_set_target`, "dao", guardian, "set_target", { pool: id(pool), enabled: true });
  await invoke(
    `${prefix}pool_propose_guardian`,
    "dao",
    pool,
    "propose_admin",
    { new_admin: id(guardian) },
    "hand-over, step 1",
  );
  await invoke(
    `${prefix}guardian_accept_pool`,
    "dao",
    guardian,
    "accept_pool_admin",
    { pool: id(pool) },
    "hand-over, step 2",
  );
  const admin = await chain.view(id(pool), "get_admin");
  if (admin !== id(guardian)) throw new Error(`the admin of ${pool} is ${admin}, not the guardian`);
}

console.log("main pool, with a price feed only the deployer writes (TEST ONLY)");
await deploy(
  "test_feed",
  "feed",
  { admin: pub("deployer"), base: { tag: "Other", values: ["USD"] }, decimals: 14, resolution: RESOLUTION },
  "TEST FEED. SEP-40 interface, but the deployer writes the prices by hand. Not an oracle.",
);
const now = Math.floor((await chainTime(chain)) / RESOLUTION) * RESOLUTION;
/** The feed only takes newer rounds, and an interrupted run may have written one it never recorded. */
const setPrice = (name: string, token: string, price: bigint, at: number) =>
  step(name, async () => {
    const asset = stellarAsset(id(token));
    const last = await chain.view<{ timestamp: bigint } | undefined>(id("test_feed"), "lastprice", { asset });
    const timestamp = last && last.timestamp >= BigInt(at) ? last.timestamp + 1n : BigInt(at);
    return chain.invoke(keys.deployer, id("test_feed"), "set_price", { asset, price, timestamp });
  });
await setPrice("price_usdc", "token_usdc", PRICE, now);
for (let i = 19; i >= 0; i--)
  await setPrice(`price_ustry_${String(20 - i).padStart(2, "0")}`, "token_ustry", NORMAL, now - i * RESOLUTION);
await lendingPool("", "Firebreak test pool", "test_feed", [
  ["token_usdc", { c_factor: 9_500_000, l_factor: 9_500_000 }],
  ["token_ustry", {}],
]);
await invoke(
  "supply_usdc",
  "supplier",
  "pool",
  "submit",
  submit("supplier", "token_usdc", 1_000_000n * UNIT, RequestType.Supply),
);
await invoke(
  "supply_collateral",
  "borrower",
  "pool",
  "submit",
  submit("borrower", "token_ustry", 1_000n * UNIT, RequestType.SupplyCollateral),
);
await invoke(
  "first_borrow",
  "borrower",
  "pool",
  "submit",
  submit("borrower", "token_usdc", 100n * UNIT, RequestType.Borrow),
  "proof that the pool lends",
);
await firebreak("");

console.log("sandbox pool, with a price feed anyone can stage");
rec.sandbox ??= {
  contracts: {},
  attack: { collateral: String(100n * UNIT), borrow: String(5_000n * UNIT), small_borrow: String(10n * UNIT) },
  policy: {},
};
if (!has("sandbox.token_xlm"))
  place("sandbox.token_xlm", {
    id: Asset.native().contractId(PASSPHRASE),
    wasm_sha256: null,
    tx: null,
    note: "Testnet XLM, the collateral. Friendbot gives every visitor 10,000.",
  });
await deploy(
  "sandbox.token_usd",
  "token",
  {},
  "sUSD, worth nothing. A contract token, so a visitor needs no trustline to borrow it.",
);
await invoke("sandbox.token_usd_init", "deployer", "sandbox.token_usd", "initialize", {
  admin: pub("deployer"),
  decimal: 7,
  name: "Firebreak sandbox USD",
  symbol: "sUSD",
});
await deploy(
  "sandbox.feed",
  "feed",
  { admin: pub("deployer"), base: { tag: "Other", values: ["USD"] }, decimals: 14, resolution: RESOLUTION },
  "TEST FEED. Anyone can call stage(bad) to write 20 rounds of invented prices. Not an oracle.",
);
await invoke(
  "sandbox.allow_staging",
  "deployer",
  "sandbox.feed",
  "allow_staging",
  {
    prices: [
      { asset: stellarAsset(id("sandbox.token_xlm")), normal: NORMAL, bad: BAD },
      { asset: stellarAsset(id("sandbox.token_usd")), normal: PRICE, bad: PRICE },
    ],
  },
  "only these prices can be staged",
);
await invoke("sandbox.stage_normal", "visitor", "sandbox.feed", "stage", { bad: false });
// sUSD can't be collateral, so what a visitor takes at the bad price can't be used to drain the XLM others supplied.
await lendingPool("sandbox.", "Firebreak sandbox", "sandbox.feed", [
  ["sandbox.token_usd", { c_factor: 0, l_factor: 9_500_000 }],
  ["sandbox.token_xlm", {}],
]);
// So much that visitors can't use it up: 100 XLM borrows at most about 9,100 at the bad price.
const POT = 1_000_000_000_000n * UNIT;
await invoke("sandbox.mint_usd", "deployer", "sandbox.token_usd", "mint", { to: pub("supplier"), amount: POT });
await invoke(
  "sandbox.supply_usd",
  "supplier",
  "sandbox.pool",
  "submit",
  submit("supplier", "sandbox.token_usd", POT, RequestType.Supply),
);
await firebreak("sandbox.");
const sandboxTarget = { pool: id("sandbox.pool"), asset: id("sandbox.token_xlm") };
const sandboxPolicy = policyFor(id("sandbox.feed"), id("sandbox.token_xlm"), 3);
await invoke(
  "sandbox.set_policy",
  "dao",
  "sandbox.policy_engine",
  "set_policy",
  { ...sandboxTarget, policy: sandboxPolicy },
  "the tested policy, but with a hold of 3 ledgers instead of 360",
);
await step("sandbox.set_mode", async () => {
  // Going Active needs a fresh price, and an interrupted deploy may be hours old.
  await chain.invoke(keys.visitor, id("sandbox.feed"), "stage", { bad: false });
  return chain.invoke(keys.dao, id("sandbox.policy_engine"), "set_mode", { ...sandboxTarget, mode: 1 });
});
rec.sandbox.policy = sandboxPolicy;
saveRecord(rec);

console.log("pool controlled like Fixed v2.1 on mainnet, before Firebreak");
rec.status_admin ??= {
  copies: FIXED_V2,
  contracts: {},
  multisig: { account: pub("multisig"), signers: SIGNERS.map(pub), threshold: THRESHOLD },
  policy: {},
};
await step(
  "status_admin.multisig",
  async () => {
    const account = await chain.server.getAccount(pub("multisig"));
    const builder = new TransactionBuilder(account, {
      fee: String(TESTNET_BID),
      networkPassphrase: PASSPHRASE,
    }).setTimeout(300);
    for (const s of SIGNERS)
      builder.addOperation(Operation.setOptions({ signer: { ed25519PublicKey: pub(s), weight: 1 } }));
    builder.addOperation(
      Operation.setOptions({
        masterWeight: 0,
        lowThreshold: THRESHOLD,
        medThreshold: THRESHOLD,
        highThreshold: THRESHOLD,
      }),
    );
    const tx = builder.build();
    // An earlier deployment with the same keys already switched the account's own key off. Then four signers confirm the same setup.
    const own = (await (await fetch(`${TESTNET_HORIZON}/accounts/${pub("multisig")}`)).json()).signers.find(
      (s: { key: string }) => s.key === pub("multisig"),
    );
    tx.sign(...(own.weight ? [keys.multisig] : SIGNERS.slice(0, THRESHOLD).map((s) => keys[s])));
    const sent = await chain.submit(tx);
    if (!sent.ok) throw new Error(`the multisig was not set up: ${sent.hash}`);
    return sent;
  },
  "seven signers of weight 1, all thresholds 4, the key of the account itself switched off",
);
await deploy(
  "status_admin.feed",
  "feed",
  { admin: pub("deployer"), base: { tag: "Other", values: ["USD"] }, decimals: 14, resolution: RESOLUTION },
  "TEST FEED. Anyone can call stage(bad) to write 20 rounds of invented prices. Not an oracle.",
);
await invoke(
  "status_admin.allow_staging",
  "deployer",
  "status_admin.feed",
  "allow_staging",
  {
    prices: [
      { asset: stellarAsset(id("token_ustry")), normal: NORMAL, bad: BAD },
      { asset: stellarAsset(id("token_usdc")), normal: PRICE, bad: PRICE },
    ],
  },
  "only these prices can be staged",
);
await invoke("status_admin.stage_normal", "anyone", "status_admin.feed", "stage", { bad: false });
const SMALL_LP = LP / 10n; // only our own accounts borrow here
await invoke("status_admin.comet_join", "deployer", "comet", "join_pool", {
  pool_amount_out: SMALL_LP,
  max_amounts_in: [21n * SMALL_LP, SMALL_LP],
  user: pub("deployer"),
});
await lendingPool(
  "status_admin.",
  "Fixed v2.1 style test pool",
  "status_admin.feed",
  [
    ["token_usdc", { c_factor: 9_500_000, l_factor: 9_500_000 }],
    ["token_ustry", {}],
  ],
  SMALL_LP,
);
await deploy(
  "status_admin.status_admin",
  "status_admin",
  { owner: pub("multisig") },
  "The admin of the pool. Unmodified mainnet WASM of pool-status-admin, owned by the 4-of-7 multisig.",
);
await deploy(
  "status_admin.rehearsal",
  "status_admin",
  { owner: pub("multisig") },
  "A second status-admin that serves no pool. The multisig rehearses the hand-over and the way back with it.",
);
await invoke(
  "status_admin.propose",
  "dao",
  "status_admin.pool",
  "propose_admin",
  { new_admin: id("status_admin.status_admin") },
  "the account that set up the pool gives it to the status-admin",
);
await step(
  "status_admin.accept",
  () => multisigSend(chain, keys, id("status_admin.status_admin"), "accept_admin", { pool: id("status_admin.pool") }),
  "signed by 4 of 7",
);
await invoke("status_admin.mint_usdc", "deployer", "token_usdc", "mint", {
  to: pub("supplier"),
  amount: 100_000n * UNIT,
});
await invoke(
  "status_admin.supply_usdc",
  "supplier",
  "status_admin.pool",
  "submit",
  submit("supplier", "token_usdc", 100_000n * UNIT, RequestType.Supply),
);
await invoke(
  "status_admin.supply_collateral",
  "borrower",
  "status_admin.pool",
  "submit",
  submit("borrower", "token_ustry", 1_000n * UNIT, RequestType.SupplyCollateral),
);
await invoke(
  "status_admin.first_borrow",
  "borrower",
  "status_admin.pool",
  "submit",
  submit("borrower", "token_usdc", 100n * UNIT, RequestType.Borrow),
  "proof that the pool lends",
);
await deploy(
  "status_admin.guardian",
  "guardian",
  { dao: pub("multisig"), policy_engine: undefined },
  "Its DAO is the multisig. In charge of nothing until the multisig hands over.",
);
await deploy(
  "status_admin.foreign_guardian",
  "guardian",
  { dao: pub("dao"), policy_engine: undefined },
  "Same code, but its DAO is another account. Used once, to show that it is refused as the owner.",
);
await deploy("status_admin.policy_engine", "policy_engine", {
  dao: pub("multisig"),
  guardian: id("status_admin.guardian"),
});
// Level 4: with 75% of the backstop queued for withdrawal, Blend's own rules can lift level 2, but not level 4.
rec.status_admin.policy = policyFor(id("status_admin.feed"), id("token_ustry"), 3, 4);
saveRecord(rec);

console.log("twins: two pools on one feed, one of them with Firebreak");
rec.twins ??= {
  contracts: {},
  policy: {},
  scale: "",
  collateral: String(153_0032374n), // 153,003 USTRY went in as collateral on the day
  loans: [
    {
      symbol: "sUSDC",
      token: "token_usdc",
      amount: "140000000",
      usd: 14,
      february_amount: "14000",
      february_tx: "01c2ba7553c2e22d64adca8849a30f296c76fcd91f49a2eca383113d7d307b8b",
    },
    {
      symbol: "sUSDC",
      token: "token_usdc",
      amount: "10001967040",
      usd: 1_000.196704,
      february_amount: "1000196.7040837",
      february_tx: "ae721cacee382bdecac8d2c47286ecd42cb4711f658bb2aec7cba60dc64a31ff",
    },
    {
      symbol: "sXLM",
      token: "token_xlm",
      amount: "612492783064",
      usd: 9_857.140925,
      february_amount: "61249278.3064502",
      february_tx: "3e81a3f7b6e17cc22d0a1f33e9dcf90e5664b125b9e61f108b8d2f082f2d4657",
    },
  ],
};
rec.twins.scale =
  "All amounts are 1/1000 of February. Testnet XLM stands in for USTRY as collateral, and it all goes in before the first loan. sUSDC and sXLM are worthless test tokens. The recovery hold is 3 ledgers, not 360. In the story the trigger is sent before the first loan; whether a bot is fast enough is measured separately, in the race.";
const XLM_FEB = 16_093_480_931_573n; // Reflector's XLM price in the round before the big loan
if (!has("twins.collateral"))
  place("twins.collateral", {
    id: Asset.native().contractId(PASSPHRASE),
    wasm_sha256: null,
    tx: null,
    note: "Testnet XLM, in the role of USTRY. Friendbot gives every visitor 10,000.",
  });
for (const [name, symbol] of [
  ["twins.token_usdc", "sUSDC"],
  ["twins.token_xlm", "sXLM"],
]) {
  await deploy(
    name,
    "token",
    {},
    `${symbol}, worth nothing. A contract token, so nobody needs a trustline to borrow it.`,
  );
  await invoke(`${name}_init`, "deployer", name, "initialize", {
    admin: pub("deployer"),
    decimal: 7,
    name: `Firebreak twins ${symbol}`,
    symbol,
  });
}
await deploy(
  "twins.feed",
  "feed",
  { admin: pub("deployer"), base: { tag: "Other", values: ["USD"] }, decimals: 14, resolution: RESOLUTION },
  "TEST FEED, read by both pools. Anyone can call stage(bad) to write 20 rounds of invented prices. Not an oracle.",
);
await invoke(
  "twins.allow_staging",
  "deployer",
  "twins.feed",
  "allow_staging",
  {
    prices: [
      { asset: stellarAsset(id("twins.collateral")), normal: NORMAL, bad: BAD },
      { asset: stellarAsset(id("twins.token_usdc")), normal: PRICE, bad: PRICE },
      { asset: stellarAsset(id("twins.token_xlm")), normal: XLM_FEB, bad: XLM_FEB },
    ],
  },
  "only these prices can be staged",
);
await invoke("twins.stage_normal", "anyone", "twins.feed", "stage", { bad: false });
if (!rec.transactions["twins.comet_join"]) {
  const live_until = (await chain.server.getLatestLedger()).sequence + 17_280;
  for (const t of ["token_blnd", "token_usdc"])
    await invoke(`twins.approve_${t}`, "deployer", t, "approve", {
      from: pub("deployer"),
      spender: id("comet"),
      amount: allow,
      live_until_ledger: live_until,
      expiration_ledger: live_until,
    });
}
await invoke("twins.comet_join", "deployer", "comet", "join_pool", {
  pool_amount_out: 2n * SMALL_LP,
  max_amounts_in: [42n * SMALL_LP, 2n * SMALL_LP],
  user: pub("deployer"),
});
for (const t of ["twins.token_usdc", "twins.token_xlm"])
  await invoke(`${t}_mint`, "deployer", t, "mint", { to: pub("supplier"), amount: 2n * POT });
for (const twin of ["control", "protected"]) {
  await lendingPool(
    `twins.${twin}_`,
    `Twin ${twin}`,
    "twins.feed",
    [
      ["twins.token_usdc", { c_factor: 0, l_factor: 9_500_000 }],
      ["twins.token_xlm", { c_factor: 0, l_factor: 9_500_000 }],
      ["twins.collateral", {}],
    ],
    SMALL_LP,
  );
  await invoke(`twins.${twin}_supply`, "supplier", `twins.${twin}_pool`, "submit", {
    ...submit("supplier", "twins.token_usdc", POT, RequestType.Supply),
    requests: ["twins.token_usdc", "twins.token_xlm"].map((t) => ({
      address: id(t),
      amount: POT,
      request_type: RequestType.Supply,
    })),
  });
}
await firebreak("twins.protected_");
const twin = { pool: id("twins.protected_pool"), asset: id("twins.collateral") };
rec.twins.policy = policyFor(id("twins.feed"), twin.asset, 3);
await invoke(
  "twins.set_policy",
  "dao",
  "twins.protected_policy_engine",
  "set_policy",
  { ...twin, policy: rec.twins.policy },
  "the tested policy, but with a hold of 3 ledgers instead of 360",
);
await step("twins.set_mode", async () => {
  await chain.invoke(keys.anyone, id("twins.feed"), "stage", { bad: false });
  return chain.invoke(keys.dao, id("twins.protected_policy_engine"), "set_mode", { ...twin, mode: 1 });
});
saveRecord(rec);

/** New entries live only about 7 days on testnet. Keeps everything these calls read alive for 60. */
const keepAlive = (name: string, reads: [string, string, Args][]) =>
  step(
    name,
    async () => {
      const entries = new Map<string, xdr.LedgerKey>();
      for (const [name, fn, args] of reads) {
        const role = ROLES.find((r) => pub(r) === args.from) ?? "borrower";
        const { transactionData } = await chain.simulate(
          await chain.build(pub(role), await chain.callOp(id(name), fn, args)),
          fn,
        );
        for (const k of [...transactionData.getReadOnly(), ...transactionData.getReadWrite()])
          if (k.type === "contractData" || k.type === "contractCode") entries.set(k.toXDR("base64"), k);
      }
      const op = Operation.extendFootprintTtl({ extendTo: 60 * 17_280 });
      const bare = await chain.build(pub("deployer"), op);
      const data = new SorobanDataBuilder().setReadOnly([...entries.values()]).build();
      const tx = TransactionBuilder.cloneFrom(bare, { fee: String(TESTNET_BID), sorobanData: data }).build();
      const ready = rpc.assembleTransaction(tx, await chain.simulate(tx, "extend_ttl")).build();
      ready.sign(keys.deployer);
      const sent = await chain.submit(ready);
      if (!sent.ok) throw new Error(`extend_ttl failed: ${sent.hash}`);
      return sent;
    },
    "testnet entries would otherwise expire after about a week",
  );
await keepAlive("extend_ttl", [
  ["pool", "submit", submit("borrower", "token_usdc", UNIT, RequestType.Borrow)],
  ["pool", "submit", submit("supplier", "token_usdc", UNIT, RequestType.Withdraw)],
  ["backstop", "pool_data", { pool: id("pool") }],
  ["pool_factory", "is_pool", { pool_address: id("pool") }],
  ["emitter", "get_backstop", {}],
  ["comet", "get_total_supply", {}],
  ["guardian", "is_ready", { pool: id("pool"), engine: id("policy_engine") }],
  ["policy_engine", "dao", {}],
  ["token_blnd", "decimals", {}],
  ["token_ustry", "decimals", {}],
  ["sandbox.pool", "submit", { ...submit("visitor", "sandbox.token_xlm", UNIT, RequestType.SupplyCollateral) }],
  ["sandbox.feed", "stage", { bad: false }],
  ["sandbox.pool", "submit", submit("supplier", "sandbox.token_usd", UNIT, RequestType.Withdraw)],
  ["backstop", "pool_data", { pool: id("sandbox.pool") }],
  ["sandbox.guardian", "is_ready", { pool: id("sandbox.pool"), engine: id("sandbox.policy_engine") }],
  ["sandbox.policy_engine", "check", sandboxTarget],
  ["sandbox.policy_engine", "mode", sandboxTarget],
  ["sandbox.policy_engine", "assets", { pool: id("sandbox.pool") }],
]);
await keepAlive("status_admin.extend_ttl", [
  ["status_admin.pool", "submit", submit("borrower", "token_usdc", UNIT, RequestType.Borrow)],
  ["status_admin.pool", "submit", submit("supplier", "token_usdc", UNIT, RequestType.Withdraw)],
  ["status_admin.feed", "stage", { bad: false }],
  ["status_admin.status_admin", "get_owner", {}],
  ["status_admin.rehearsal", "get_owner", {}],
  ["status_admin.guardian", "dao", {}],
  ["status_admin.policy_engine", "dao", {}],
]);
await keepAlive("twins.extend_ttl", [
  ...["twins.control_pool", "twins.protected_pool"].map((p): [string, string, Args] => [
    p,
    "submit",
    submit("supplier", "twins.token_xlm", UNIT, RequestType.Withdraw),
  ]),
  ...["twins.control_pool", "twins.protected_pool"].map((p): [string, string, Args] => [
    p,
    "submit",
    submit("supplier", "twins.collateral", UNIT, RequestType.SupplyCollateral),
  ]),
  ["twins.feed", "stage", { bad: false }],
  ["twins.protected_guardian", "is_ready", { pool: twin.pool, engine: id("twins.protected_policy_engine") }],
  ["twins.protected_policy_engine", "check", twin],
  ["twins.protected_policy_engine", "mode", twin],
  ["twins.protected_policy_engine", "assets", { pool: twin.pool }],
]);

for (const p of ["pool", "sandbox.pool", "status_admin.pool", "twins.control_pool", "twins.protected_pool"]) {
  const { status } = await chain.view<{ status: number }>(id(p), "get_config");
  console.log(`${p} ${id(p)} is ${POOL_STATUS[status]}; its admin is ${await chain.view(id(p), "get_admin")}`);
}
