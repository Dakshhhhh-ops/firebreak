// Puts the lock in front of a pool that runs Blend's code, on the test network, in one command. It creates a policy engine and a lock, owned by the pool's admin,
// sets a price policy and an hourly ceiling for every asset of the pool, and hands the lock the pool's admin role. Nothing about the pool's money moves.
//   node scripts/install-lock.ts --pool <id> --second <feed> --dry-run   sends nothing: reads the pool and prints every call with its arguments
//   node scripts/install-lock.ts --pool <id> --second <feed>             sends them, signed with the admin's test network key (~/.config/firebreak/testnet-keys.json)
//     --second <feed>        a second price source with the SEP-40 interface and a price for each asset. Give it twice for two; one that agrees is then enough. Required
//     --ceiling <asset>=<n>  the hourly ceiling of an asset, by symbol (XLM for lumens) or address, in whole tokens. Default: 5% of what the pool holds of it now
//     --wasm <file>          another build of the lock. Default: lock v3, deployments/wasm/firebreak_door_v3.wasm
//     --owner-delay <s>      the lock's owner and the policy engine's DAO and guardian are then a new contracts/owner-delay (deployments/wasm/firebreak_owner_delay_v4.wasm)
//                            whose admin is the pool's admin, so set_policy, set_rule, install and every later change of the lock or the engine wait <s> seconds; freeze does not.
//                            The script queues set_policy, set_rule and install there, waits, and runs them
//     --grace <s>            with --owner-delay: how long a queued call may still run after its wait; later it is refused and has to be queued again. Default 7 days
//     --delay-admin <G...>   with --owner-delay: another admin of the owner delay than the pool's admin, such as a multisig account. FIREBREAK_DELAY_SIGNERS=<secret>,<secret>...
//                            are then the keys that sign its queue calls, as many as its threshold needs; the pool's admin sends them
//     --no-owner-protection-test-only  without --owner-delay a real run is refused; this flag lets one key own the lock at once, with a loud warning. Test pools only
//   FIREBREAK_SECRET=<secret key> signs with that key instead of the saved ones, if it is the key needed: for a test pool whose admin is a fresh Friendbot account
//   node scripts/install-lock.ts --pool <id> --remove [--dry-run]       takes the lock out again: its owner calls give_back, and is the pool's admin again
// The calls are those of new-pool.ts --plan that concern the lock, in the same order. The record goes to deployments/testnet-install-lock.json, without any key.
import { readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { Keypair, POOL_STATUS, sha256, type Args } from "../packages/sdk/src/index.ts";
import { CLOSED } from "./door-lib.ts";
import {
  DEPLOYMENTS,
  ROOT,
  SIGNERS,
  deployedAt,
  keep,
  loadKeys,
  loadRecord,
  ownerProtection,
  saveRecord,
  sendForMultisig,
  waitUntil,
  txLink,
  type Role,
} from "./lib.ts";
import {
  CODE,
  LATER,
  LOCK,
  chain,
  create,
  fees,
  invoke,
  journal,
  ownerCall,
  ownerCalls,
  putCode,
  saltOf,
  show,
  step,
  title,
  transactions,
  type Settings,
  type Step,
  type Wallet,
} from "./new-pool.ts";

const USAGE =
  "usage: node scripts/install-lock.ts --pool <id> --second <feed> [--second <feed>] [--ceiling <asset>=<tokens>]... [--wasm <file>] (--owner-delay <seconds> | --no-owner-protection-test-only) [--dry-run], or --pool <id> --remove [--dry-run]";
/** XLM's numbers in examples/new-pool.json, for every asset: require_ref on refused no honest loan in our ten-user test (docs/TEN-USERS.md). */
const RULE = { band_bps: 750, require_ref: true, min_history: 18 },
  MAX_AGE = 1800;
const LOCK_CALLS = ["upload", "create", "set_policy", "set_rule", "propose_admin", "install"];
const DELAY_CODE = "deployments/wasm/firebreak_owner_delay_v4.wasm";
const WEEK = 7 * 86_400;
const need = (ok: unknown, why: string): void => {
  if (!ok) throw new Error(why);
};

const { values: o } = parseArgs({
  options: {
    pool: { type: "string" },
    second: { type: "string", multiple: true },
    ceiling: { type: "string", multiple: true },
    wasm: { type: "string" },
    "owner-delay": { type: "string" },
    grace: { type: "string" },
    "delay-admin": { type: "string" },
    record: { type: "string" },
    "no-owner-protection-test-only": { type: "boolean" },
    remove: { type: "boolean" },
    "dry-run": { type: "boolean" },
  },
});
need(
  o.pool &&
    (o.remove
      ? !o.second && !o.ceiling && !o.wasm && o["owner-delay"] === undefined && !o["no-owner-protection-test-only"]
      : o.second?.length),
  USAGE,
);
const delay = o["owner-delay"] === undefined ? undefined : Number(o["owner-delay"]),
  grace = Number(o.grace ?? WEEK);
need(
  delay === undefined || (Number.isSafeInteger(delay) && delay > 0),
  `--owner-delay ${o["owner-delay"]}: a whole number of seconds above 0`,
);
const testOnly = o["no-owner-protection-test-only"];
const warning = o.remove ? undefined : ownerProtection({ delay, testOnly, dryRun: o["dry-run"] });
if (warning) console.warn(warning);
need(
  Number.isSafeInteger(grace) && grace > 0 && (delay || (o.grace === undefined && o["delay-admin"] === undefined)),
  `--grace ${o.grace}: a whole number of seconds above 0, with --owner-delay`,
);
/** `--record`: another file for the record, so that one run does not replace the record of another. */
const RECORD = o.record ? resolve(o.record) : join(DEPLOYMENTS, "testnet-install-lock.json");
const delaySigners = (process.env.FIREBREAK_DELAY_SIGNERS ?? "")
  .split(",")
  .filter(Boolean)
  .map((k) => Keypair.fromSecret(k));
need(
  !o["delay-admin"] || /^G[A-Z2-7]{55}$/.test(o["delay-admin"]),
  `--delay-admin ${o["delay-admin"]}: an account address`,
);
need(
  !o["delay-admin"] || o["dry-run"] || delaySigners.length > 0,
  "--delay-admin needs FIREBREAK_DELAY_SIGNERS, the keys that sign for it",
);
if (!o.remove) o.wasm ??= "deployments/wasm/firebreak_door_v3.wasm";
const pool = o.pool!,
  seconds = o.second ?? [];
const signer = (address: string, of: string): Wallet => {
  if (process.env.FIREBREAK_SECRET) {
    const key = Keypair.fromSecret(process.env.FIREBREAK_SECRET);
    need(key.publicKey() === address, `FIREBREAK_SECRET is not the key of ${of} ${address}, so nothing was sent`);
    return { name: "FIREBREAK_SECRET", key, address };
  }
  const role = Object.entries(loadKeys()).find(([, k]) => k.publicKey() === address);
  need(role, `none of the test network keys is ${of} ${address}, so nothing was sent`);
  return { name: role![0], key: role![1], address };
};
const ceilings = new Map(
  (o.ceiling ?? []).map((c) => {
    const [asset, n] = c.split("=");
    need(asset && /^\d+$/.test(n ?? ""), `--ceiling ${c}: write it as <asset>=<whole tokens>`);
    return [asset, Number(n)] as const;
  }),
);
if (o.wasm) {
  // shortcut: a file on another drive than the repo can't be read by new-pool.ts, so keep it inside the repo
  const file = relative(ROOT, resolve(o.wasm));
  Object.assign(LOCK, { file, sha256: sha256(readFileSync(join(ROOT, file))) });
  CODE.door = file;
}
await chain.assertTestnet();

if (o.remove) {
  const lock = await chain.view<string>(pool, "get_admin");
  need(
    lock.startsWith("C") && (await chain.view<boolean>(lock, "installed").catch(() => false)),
    `the pool's admin is ${lock}, not a lock that is in`,
  );
  const owner = await chain.view<string>(lock, "owner");
  console.log(
    `The lock ${lock} gives ${pool} back to its owner ${owner}: one call, give_back. It asks no price and has no delay.`,
  );
  if (o["dry-run"]) {
    await chain.simulate(
      await chain.build(owner, await chain.callOp(lock, "give_back", { to: owner }), "0"),
      "give_back",
    );
    console.log("Dry run: the network would take it. Nothing was sent.");
  } else {
    const by = signer(owner, "the lock's owner");
    const { hash } = await chain.invoke(by.key, lock, "give_back", { to: owner });
    const [admin, { min_collateral }] = await Promise.all([
      chain.view<string>(pool, "get_admin"),
      chain.view<{ min_collateral: bigint }>(pool, "get_config"),
    ]);
    need(
      admin === owner && min_collateral !== CLOSED,
      `unexpected: after ${hash} the pool's admin is ${admin} and its min_collateral ${min_collateral}`,
    );
    // The install of this pool keeps its record, and the way out goes into it too.
    const rec = loadRecord<{ pool: string; transactions: object[] } & Record<string, unknown>>(RECORD);
    if (rec?.pool === pool)
      saveRecord(
        {
          ...rec,
          removed_at: new Date().toISOString(),
          min_collateral_after: String(min_collateral),
          transactions: [
            ...rec.transactions,
            { by: by.name, what: "give_back on the lock: the owner is the admin again", hash },
          ],
        },
        RECORD,
      );
    console.log(
      `${txLink(hash)}\nThe owner is the pool's admin again, with the min_collateral it had. The pool lends without the lock now.`,
    );
  }
  process.exit(0);
}

// ---------------------------------------------------------------- what the pool is now
const blend = sha256(readFileSync(join(ROOT, CODE.pool))),
  code = await chain.wasmHash(pool);
need(code === blend, `${pool} doesn't run Blend's pool code: it has ${code ?? "no code"}, Blend's is ${blend}`);
const admin = await chain.view<string>(pool, "get_admin");
need(
  admin.startsWith("G"),
  `the pool's admin is ${admin}, a contract. A lock may be in already; its admin has to be an account`,
);
const delayAdmin = o["delay-admin"] ?? admin;
const config = await chain.view<{ oracle: string; min_collateral: bigint; status: number }>(pool, "get_config");
need(config.min_collateral !== CLOSED, "the pool is closed already: its min_collateral is the largest number there is");
const assets = await Promise.all(
  (await chain.view<string[]>(pool, "get_reserve_list")).map(async (token) => {
    const { config: reserve, data } = await chain.view<{
      config: Args & { decimals: number; c_factor: number };
      data: { b_supply: bigint; b_rate: bigint };
    }>(pool, "get_reserve", { asset: token });
    const name = await chain.view<string>(token, "symbol"),
      symbol = name === "native" ? "XLM" : name;
    need(
      reserve.c_factor < 10_000_000,
      `c_factor of ${symbol} is 100%, so a false price of the pool's own source can get past the lock`,
    );
    const held = Number((data.b_supply * data.b_rate) / 10n ** 12n / 10n ** BigInt(reserve.decimals)); // b_rate has 12 decimals
    const hourly_ceiling = ceilings.get(symbol) ?? ceilings.get(token) ?? Math.floor(held / 20);
    return {
      symbol,
      token,
      held,
      second_prices: seconds.map((s) => ({ source: { Sep40: [s, { Stellar: token }] }, max_age: MAX_AGE })),
      price_rule: RULE,
      hourly_ceiling,
      reserve,
    } as Settings["assets"][number] & { held: number };
  }),
);
need(assets.length > 0, "the pool has no assets yet. Add them first: the lock needs a rule for each");
for (const key of ceilings.keys())
  need(
    assets.some((a) => a.symbol === key || a.token === key),
    `--ceiling ${key}: the pool has no such asset`,
  );
// Only the fields that the lock's calls read are filled in.
const settings = {
  owner: admin,
  assets,
  pool: { oracle: config.oracle },
  insurance: { tokens: 0 },
} as unknown as Settings;
const made = { ...LATER, pool },
  calls = () => ownerCalls(settings, made).filter((s) => LOCK_CALLS.includes(s.call));
const fields = (s: Step) =>
  s.call === "upload"
    ? { file: CODE[s.on], sha256: sha256(readFileSync(join(ROOT, CODE[s.on]))) }
    : s.call === "create"
      ? { file: CODE[s.on], ...s.args }
      : { contract: s.on === "pool" ? pool : made[s.on as "engine" | "door"], ...s.args };

/** One call of the plan with --owner-delay, how it is shown, and how it is sent. */
interface Planned {
  who: "The owner" | "Anyone" | "Nobody";
  title: string;
  what: string;
  fields: Record<string, unknown>;
  send: (by: Wallet, label: string) => Promise<unknown>;
}
const DELAY_TITLE = `create the owner delay for ${pool.slice(0, 6)}`;
/** The calls of the lock, with its owner a new owner delay at `delayId`: the lock's own owner calls are queued there, and run after the wait. */
const delayPlan = (delayId = "<the owner delay>"): Planned[] => {
  const plan: Planned[] = [],
    queued: Step[] = [];
  const of = (s: Step): Planned => ({
    who: s.who === "owner" ? "The owner" : "Anyone",
    title: `${title(s)}${s.call === "create" ? ` for ${pool.slice(0, 6)}` : ""}`,
    what: s.what,
    fields: fields(s),
    send: (by, label) => ownerCall(s, label, by, settings, made),
  });
  /** The queue call, signed by the pool's admin if it is the delay's admin, or else by FIREBREAK_DELAY_SIGNERS for it and sent by the pool's admin. */
  const queue = (by: Wallet, label: string, call: Record<string, unknown>) =>
    step(by, label, async () => {
      if (!o["delay-admin"]) return chain.invoke(by.key, delayId, "queue", { call });
      const keys = { anyone: by.key, ...Object.fromEntries(delaySigners.map((k, i) => [SIGNERS[i], k])) } as Record<
        Role,
        Keypair
      >;
      const sent = await sendForMultisig(chain, keys, delayId, "queue", { call }, delaySigners.length);
      need(sent.ok, `${label}: the owner delay refused the queue, ${sent.hash}`);
      return sent;
    });
  for (const s of calls()) {
    if (
      (s.on === "door" && (s.call === "set_rule" || s.call === "install")) ||
      (s.on === "engine" && s.call === "set_policy")
    ) {
      const target = s.on === "door" ? "Lock" : "Engine";
      plan.push({
        who: "The owner",
        title: `queue ${title(s)}, call ${queued.length} of the owner delay`,
        what: `${s.what} The owner delay makes this call only after ${delay} s, and at most ${grace} s later.`,
        fields: { contract: delayId, target, call: s.call, ...s.args },
        send: async (by, label) =>
          queue(by, label, {
            target: { tag: target },
            name: s.call,
            args: (await chain.spec(made[s.on as "door" | "engine"])).funcArgsToScVals(s.call, s.args),
          }),
      });
      queued.push(s);
      continue;
    }
    if (s.on === "door" && s.call === "create") s.args.owner = delayId;
    if (s.on === "engine" && s.call === "create") Object.assign(s.args, { dao: delayId, guardian: delayId }); // the engine names no key: its guardian is only called, never signs
    plan.push(of(s));
    if (s.on === "door" && s.call === "upload")
      plan.push({
        who: "Anyone",
        title: "upload the code of the owner delay",
        what: "contracts/owner-delay: the owner of the lock and the DAO of the engine, whose calls wait.",
        fields: { file: DELAY_CODE, sha256: sha256(readFileSync(join(ROOT, DELAY_CODE))) },
        send: (by, label) => putCode(by, label, DELAY_CODE),
      });
    const init = () => ({
      admin: delayAdmin,
      lock: made.door,
      engine: made.engine,
      delay: BigInt(delay!),
      grace: BigInt(grace),
    });
    if (s.on === "door" && s.call === "create")
      plan.push({
        who: "The owner",
        title: DELAY_TITLE,
        what: `The owner of the lock and the engine's DAO. Its admin, ${o["delay-admin"] ? delayAdmin : "the pool's admin"}, queues their calls; anyone can run one from ${delay} s later, for ${grace} s. freeze alone does not wait.`,
        fields: { file: DELAY_CODE, ...init() },
        send: async (by, label) =>
          need(
            (await create(by, label, DELAY_CODE, init())) === delayId,
            `the owner delay is not at ${delayId}, the lock's owner`,
          ),
      });
  }
  const last = queued.length - 1;
  plan.push({
    who: "Nobody",
    title: `wait ${delay} s`,
    what: `Until the ledger time reaches runs_at of call ${last}, the last one queued. Nothing is sent. The runs must follow within ${grace} s.`,
    fields: { contract: delayId, until: `runs_at of call ${last}` },
    send: async () =>
      waitUntil(chain, Number((await chain.view<{ runs_at: bigint }>(delayId, "get", { id: last })).runs_at)),
  });
  queued.forEach((s, id) =>
    plan.push({
      who: "Anyone",
      title: `run call ${id} of the owner delay: ${title(s)}`,
      what: "The owner delay makes the call it was given, now that the delay is over.",
      fields: { contract: delayId, id },
      send: (by, label) => invoke(by, label, delayId, "run", { id }),
    }),
  );
  return plan;
};
// The owner delay's address comes from its label, and the lock that is created before it needs that address
const delayAt = () =>
  deployedAt(admin, saltOf(`${delayPlan().findIndex((p) => p.title === DELAY_TITLE) + 1}. ${DELAY_TITLE}`));

console.log(`The lock in front of ${pool}, on Stellar's test network${o["dry-run"] ? ". Dry run: nothing is sent" : ""}
The pool:      Blend's own code, ${POOL_STATUS[config.status] ?? `status ${config.status}`}. Its admin, ${admin}, becomes ${delay ? `the admin of a new owner delay of ${delay} s, which owns the lock` : "the owner of the lock"}
${
  delay
    ? `The delay:     every change of the lock and of its policy engine waits ${delay} s and may then run for ${grace} s. The owner delay's admin is ${delayAdmin}
`
    : ""
}Its price:     ${config.oracle}, which the lock judges
Second price:  ${seconds.join(", ")}${seconds.length > 1 ? ", one that agrees is enough" : ""}, at most ${MAX_AGE / 60} minutes old
The rule:      a price within ${RULE.band_bps / 100}% of its own median and agreed by the second source, ${RULE.min_history} of the 19 earlier prices there
The lock:      ${LOCK.file}, sha256 ${LOCK.sha256}. Not audited`);
for (const a of assets)
  console.log(
    `${a.symbol.padEnd(14)} the pool holds ${a.held.toLocaleString("en-US")}. Ceiling ${a.hourly_ceiling.toLocaleString("en-US")} an hour${ceilings.has(a.symbol) || ceilings.has(a.token) ? "" : ", 5% of that"}${a.hourly_ceiling ? "" : ": nothing can be borrowed until you raise it with set_rule"}`,
  );
for (const s of seconds)
  for (const a of assets) {
    const p = await chain
      .view<{ price: bigint } | undefined>(s, "lastprice", { asset: { tag: "Stellar", values: [a.token] } })
      .catch(() => "no answer");
    console.log(
      `${"".padEnd(14)} ${s.slice(0, 8)}… says for ${a.symbol}: ${typeof p === "string" ? p : p ? String(p.price) : "no price yet"}`,
    );
  }

if (o["dry-run"] && delay) {
  const plan = delayPlan(delayAt());
  plan.forEach((p, i) => {
    console.log(`\n${i + 1}. ${p.who}: ${p.title}\n   ${p.what}`);
    for (const [k, v] of Object.entries(p.fields)) console.log(`     ${k.padEnd(20)}${show(v)}`);
  });
  console.log(`\n${plan.length - 1} calls and one wait of ${delay} s. Run it again without --dry-run to send them.`);
} else if (o["dry-run"]) {
  calls().forEach((s, i) => {
    console.log(`\n${i + 1}. ${s.who === "owner" ? "The owner" : "Anyone"}: ${title(s)}\n   ${s.what}`);
    for (const [k, v] of Object.entries(fields(s))) console.log(`     ${k.padEnd(20)}${show(v)}`);
  });
  console.log(`\n${calls().length} calls. Run it again without --dry-run to send them.`);
} else {
  const by = signer(admin, "the pool's admin");
  console.log(`\nSigned by the test network key "${by.name}"`);
  // A saved copy of every transaction (deployments/evidence), and its outcome in the record.
  journal.keep = (_by, _what, sent) => {
    const { hash: _, ...outcome } = keep(sent);
    Object.assign(transactions.at(-1)!, outcome);
  };
  const delayId = delay ? delayAt() : undefined;
  if (delayId)
    for (const i of delayPlan(delayId).keys()) {
      const p = delayPlan(delayId)[i]; // asked again each time: the call before may have made an address
      await p.send(by, `${i + 1}. ${p.title}`);
    }
  else
    for (const i of calls().keys()) {
      const s = calls()[i]; // asked again each time: the call before may have made an address
      // shortcut: create's salt comes from this label, so the pool is in it. A second install by the same owner on the same pool needs another label
      await ownerCall(
        s,
        `${i + 1}. ${title(s)}${s.call === "create" ? ` for ${pool.slice(0, 6)}` : ""}`,
        by,
        settings,
        made,
      );
    }
  const [now, closed, installed] = await Promise.all([
    chain.view<string>(pool, "get_admin"),
    chain.view<{ min_collateral: bigint }>(pool, "get_config"),
    chain.view<boolean>(made.door, "installed"),
  ]);
  need(
    now === made.door && closed.min_collateral === CLOSED && installed,
    `unexpected: the pool's admin is ${now}, its min_collateral ${closed.min_collateral}, installed ${installed}`,
  );
  const file = RECORD;
  saveRecord(
    {
      network: "testnet",
      installed_at: new Date().toISOString(),
      command: `node scripts/install-lock.ts --pool ${pool} ${seconds.map((s) => `--second ${s}`).join(" ")}${[...ceilings].map(([k, n]) => ` --ceiling ${k}=${n}`).join("")}${delay ? ` --owner-delay ${delay}${o.grace ? ` --grace ${grace}` : ""}${o["delay-admin"] ? ` --delay-admin ${delayAdmin}` : ""}` : ""}${testOnly ? " --no-owner-protection-test-only" : ""}${o.record ? ` --record ${relative(ROOT, RECORD).replaceAll("\\", "/")}` : ""}`,
      pool,
      owner: admin,
      owner_key: by.name,
      lock_wasm: LOCK,
      ...(delayId && {
        owner_delay_seconds: delay,
        owner_delay_grace_seconds: grace,
        owner_delay_admin: delayAdmin,
        owner_delay_wasm: { file: DELAY_CODE, sha256: sha256(readFileSync(join(ROOT, DELAY_CODE))) },
      }),
      contracts: {
        engine: made.engine,
        lock: made.door,
        ...(delayId && { owner_delay: delayId }),
        price_source: config.oracle,
        second_price_sources: seconds,
      },
      rules: assets.map(({ symbol, token, hourly_ceiling }) => ({
        symbol,
        token,
        hourly_ceiling,
        ...RULE,
        max_age: MAX_AGE,
      })),
      fees_xlm: fees / 1e7,
      transactions,
    },
    file,
  );
  console.log(`\nThe lock ${made.door} is the pool's admin, and the pool lends only through it. ${transactions.length} transactions, ${(fees / 1e7).toFixed(2)} test XLM in fees. Record: ${file}
${delayId ? `Its owner and the engine's DAO is the owner delay ${delayId}: to take it out, its admin queues give_back there and anyone runs it ${delay} s later, within ${grace} s. --remove can't do that` : `To take it out again: node scripts/install-lock.ts --pool ${pool} --remove`}`);
}
