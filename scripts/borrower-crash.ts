// A borrower in a false crash, on testnet: two equal Blend pools, one with lock v3 and one without. Recorded in deployments/testnet-borrower-crash.json.
// Every wallet is new from friendbot, and so are the three test price sources: the new publisher wallet writes their prices.
//   1. A borrower takes the same healthy loan in both pools: 700 sUSDC against 1,000 XLM.
//   2. Only the pools' own price source says XLM fell 20%. The other two sources still say 1.057.
//   3. Without the lock a liquidator takes over the debt and takes part of the borrower's XLM. With lock v3 the same fill is refused.
//   4. The price comes back.
// As in the lock tests in_a_crash_a_liquidator_who_keeps_the_debt_gets_through and a_fill_is_judged_by_what_it_brings (contracts/firebreak-door/src/test/blend.rs).
//   node scripts/borrower-crash.ts         about 20 minutes
//   node scripts/borrower-crash.ts check   reads the record and says what it shows. Offline
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  Asset,
  Operation,
  PASSPHRASE,
  RequestType,
  TESTNET_BID,
  TransactionBuilder,
  stellarAsset,
  type Sent,
} from "../packages/sdk/src/index.ts";
import {
  DEPLOYMENTS,
  allowanceLike,
  chainTime,
  keep,
  loadRecord,
  saveRecord,
  signWith,
  txLink,
  type TxEntry,
} from "./lib.ts";
import { DOLLAR, NORMAL, UNIT, answerOf, settled } from "./door-lib.ts";
import {
  CODE,
  EXAMPLE,
  LATER,
  LOCK,
  chain,
  journal,
  ownerCall,
  ownerCalls,
  standIns,
  title,
  wallet,
  type Settings,
  type Step,
  type Wallet,
} from "./new-pool.ts";

export const RECORD = join(DEPLOYMENTS, "testnet-borrower-crash.json");
const V3 = {
  file: "deployments/wasm/firebreak_door_v3.wasm",
  sha256: "5b65c0b38cb6a8053bf00974edab5f1e328bf99f46bbb6b398cb31006fa39142",
};
export const PLEDGE = 1_000n,
  LOAN = 700n,
  OWN = 2_000n; // XLM, sUSDC, the liquidator's own XLM
export const LOW = (NORMAL * 80n) / 100n; // 20% below 1.057
const FILL = 6; // Blend's FillUserLiquidationAuction
/** Ledgers between the start of an auction and its fill. The part of the collateral a fill takes grows by half a percent each ledger. */
const WAIT = 100;

/** Blend's health of a loan of `debt` sUSDC against `xlm` XLM at `price` dollars, with the example's loan rules. Above 1 it can't be liquidated. */
export function health(
  xlm: bigint,
  price: bigint,
  debt: bigint,
  example: Settings = JSON.parse(readFileSync(EXAMPLE, "utf8")),
): number {
  const r = (s: string) =>
    example.assets.find((a) => a.symbol === s)!.reserve as unknown as { c_factor: number; l_factor: number };
  return (
    (Number(xlm) * (Number(price) / Number(DOLLAR)) * (r("XLM").c_factor / 1e7)) /
    (Number(debt) / (r("USDC").l_factor / 1e7))
  );
}

type Entry = TxEntry & { link: string };
interface Side {
  before: string;
  after_fill: string;
  after_price_back: string;
}
export interface CrashRecord {
  network: string;
  passphrase: string;
  note: string;
  started_at: string;
  finished_at?: string;
  contracts: Record<string, string>;
  prices: { normal: number; crash: number };
  wallets: Record<string, string>;
  setup: Entry[];
  steps: { step: string; expected: string; answer: string; observed: string; tx: Entry }[];
  /** The borrower's XLM collateral in each pool, in Blend's collateral units (b-tokens, 7 decimals). */
  borrower_collateral?: { plain: Side; locked: Side };
  /** Not sent: what the lock would answer to the same fill once all sources agree again, while the auction is still open. */
  later?: string;
}

/** What the record shows, or what is wrong with it. */
export function story(r: CrashRecord): string[] {
  const wrong: string[] = [],
    [taken, refused] = r.steps,
    c = r.borrower_collateral;
  if (!taken || taken.answer !== "Done" || !taken.tx.ok)
    wrong.push("the fill at the pool without the lock did not go through");
  if (!refused || !refused.answer.startsWith("Refused") || !refused.tx.ok)
    wrong.push("the fill through lock v3 was not refused");
  if (!c) return [...wrong, "no collateral recorded"];
  if (!(BigInt(c.plain.after_fill) < BigInt(c.plain.before)))
    wrong.push("the borrower without the lock kept all the collateral");
  if (c.locked.after_fill !== c.locked.before || c.locked.after_price_back !== c.locked.before)
    wrong.push("the borrower with the lock lost collateral");
  return wrong;
}

if (process.argv[2] === "check" && import.meta.filename === resolve(process.argv[1] ?? "")) {
  const r = loadRecord<CrashRecord>(RECORD)!,
    c = r.borrower_collateral!,
    wrong = story(r);
  for (const s of r.steps) console.log(`${s.step}\n  ${s.answer}: ${s.observed}\n  ${s.tx.link}`);
  console.log(
    `collateral without the lock: ${c.plain.before} -> ${c.plain.after_fill}; with lock v3: ${c.locked.before} -> ${c.locked.after_fill} -> ${c.locked.after_price_back}`,
  );
  console.log(wrong.length ? `WRONG: ${wrong.join("; ")}` : "the record shows what docs/MORE.md says");
  process.exit(wrong.length ? 1 : 0);
}
if (import.meta.filename === resolve(process.argv[1] ?? "") && process.argv[2] !== "check") {
  await chain.assertTestnet();
  // shortcut: new-pool.ts installs the lock named in LOCK; here it is lock v3, already on the network, for this run only.
  Object.assign(LOCK, V3);
  CODE.door = V3.file;
  function check(ok: boolean, what: string): asserts ok {
    if (!ok) throw new Error(`unexpected: ${what}`);
  }
  const rec: CrashRecord = {
    network: "testnet",
    passphrase: PASSPHRASE,
    note: "Two Blend pools from one factory, with the same code, reserves, loan rules and price sources; the locked one has lock v3 (firebreak_door_v3.wasm). All three price sources are our test feeds, not oracles: the publisher wallet writes their prices. In the crash only the pools' own source says XLM fell 20%; the two second sources still say 1.057. Every wallet is new from friendbot; nobody kept the keys.",
    started_at: new Date().toISOString(),
    contracts: {},
    prices: { normal: Number(NORMAL) / 1e14, crash: Number(LOW) / 1e14 },
    wallets: {},
    setup: [],
    steps: [],
  };
  const save = () => saveRecord(rec, RECORD);
  const entry = (sent: Sent, note?: string): Entry => ({ ...keep(sent, note), link: txLink(sent.hash) });
  journal.keep = (by, what, sent) => {
    rec.setup.push(entry(sent, `${by.name}: ${what}`));
    save();
  };
  const setup = async (sending: Promise<Sent>, why: string) => {
    const sent = await sending;
    check(sent.ok, `${why}: ${sent.hash} failed`);
    rec.setup.push(entry(sent, why));
    save();
    console.log(`  ${why.padEnd(64)} ${txLink(sent.hash)}`);
    return sent;
  };

  // ---------------------------------------------------------------- two equal pools
  console.log("two equal pools, all wallets new");
  const [owner, helper, publisher, plainBorrower, lockedBorrower, plainLiquidator, lockedLiquidator] =
    await Promise.all(
      [
        "owner",
        "helper",
        "publisher",
        "borrower without the lock",
        "borrower with the lock",
        "liquidator without the lock",
        "liquidator with the lock",
      ].map(wallet),
    );
  const there = await standIns(helper, publisher, 2),
    example: Settings = JSON.parse(readFileSync(EXAMPLE, "utf8"));
  const token: Record<string, string> = { XLM: there.xlm, USDC: there.usdc },
    further = [there.second_price_source, there.third_price_source];
  const mine: Settings = {
    ...example,
    owner: owner.address,
    pool_factory: there.pool_factory,
    pool: { ...example.pool, oracle: there.price_source },
    insurance: { fund: there.insurance_fund, from: helper.address, tokens: 50 }, // standIns(…, 2) made the insurance for two pools
    assets: example.assets
      .filter((a) => token[a.symbol])
      .map((a) => ({
        ...a,
        token: token[a.symbol],
        second_prices: a.second_prices.map(({ max_age }, i) => ({
          source: { Sep40: [further[i], { Stellar: token[a.symbol] }] },
          max_age,
        })),
      })),
  };
  const signer = { owner, anyone: helper, insurer: helper };
  const locked = { ...LATER, salt: randomBytes(32) };
  for (const i of ownerCalls(mine, locked).keys()) {
    const s = ownerCalls(mine, locked)[i];
    await ownerCall(s, `locked pool ${i + 1}. ${title(s)}`, signer[s.who], mine, locked);
  }
  // The pool without the lock: the same calls, without the engine and the lock; its owner ends Setup itself.
  const plain = { ...LATER, salt: randomBytes(32) },
    plainSteps = (): Step[] => {
      const all = ownerCalls(mine, plain).filter(
        (s) => ["factory", "pool", "fund"].includes(s.on) && s.call !== "propose_admin",
      );
      return [
        ...all.slice(0, -1),
        { who: "owner", on: "pool", call: "set_status", args: { pool_status: 3 }, what: "" },
        all.at(-1)!,
      ];
    };
  for (const i of plainSteps().keys()) {
    const s = plainSteps()[i];
    await ownerCall(s, `plain pool ${i + 1}. ${title(s)}`, signer[s.who], mine, plain);
  }
  const POOL = locked.pool,
    PLAIN = plain.pool,
    DOOR = locked.door,
    { xlm, usdc } = there;
  check(
    POOL !== PLAIN && (await chain.wasmHash(POOL)) === (await chain.wasmHash(PLAIN)),
    "the two pools run different code",
  );
  check(
    (await chain.view(POOL, "get_admin")) === DOOR && (await chain.view(PLAIN, "get_admin")) === owner.address,
    "the admins are not the lock and the owner",
  );
  Object.assign(rec.contracts, {
    locked_pool: POOL,
    plain_pool: PLAIN,
    lock_v3: DOOR,
    engine: locked.engine,
    price_source: there.price_source,
    second_price_source: there.second_price_source,
    third_price_source: there.third_price_source,
    pool_factory: there.pool_factory,
    insurance_fund: there.insurance_fund,
    xlm,
    susdc: usdc,
  });
  Object.assign(
    rec.wallets,
    Object.fromEntries(
      [owner, helper, publisher, plainBorrower, lockedBorrower, plainLiquidator, lockedLiquidator].map((w) => [
        w.name,
        w.address,
      ]),
    ),
  );
  save();

  const args = (who: Wallet, ...requests: { address: string; amount: bigint; request_type: number }[]) => ({
    from: who.address,
    spender: who.address,
    to: who.address,
    requests,
  });
  for (const pool of [POOL, PLAIN])
    await setup(
      chain.invoke(
        helper.key,
        pool,
        "submit",
        args(helper, { address: usdc, amount: 10_000n * UNIT, request_type: RequestType.Supply }),
      ),
      `a lender: 10,000 sUSDC to the ${pool === POOL ? "locked" : "plain"} pool`,
    );
  for (const b of [plainBorrower, lockedBorrower])
    await setup(
      chain.deliver(async () => {
        const tx = TransactionBuilder.cloneFrom(
          await chain.build(b.address, Operation.changeTrust({ asset: new Asset("sUSDC", helper.address) })),
          { fee: String(TESTNET_BID), networkPassphrase: PASSPHRASE },
        ).build();
        tx.sign(b.key);
        return tx;
      }, "trust sUSDC"),
      `${b.name}: can hold sUSDC`,
    );

  // ---------------------------------------------------------------- the same healthy loan in both
  const sources = [there.price_source, ...further];
  for (const f of sources)
    await setup(chain.invoke(publisher.key, f, "stage", { bad: false }), "normal prices, 20 rounds");
  const take = [
    { address: xlm, amount: PLEDGE * UNIT, request_type: RequestType.SupplyCollateral },
    { address: usdc, amount: LOAN * UNIT, request_type: RequestType.Borrow },
  ];
  const loanAt = async (b: Wallet, to: string, why: string) => {
    const sent = await setup(chain.invoke(b.key, to, "submit", args(b, ...take)), why);
    check(answerOf(sent) === "Done", `${why}: ${answerOf(sent)}`);
  };
  await loanAt(
    plainBorrower,
    PLAIN,
    `${plainBorrower.name}: 700 sUSDC against 1,000 XLM, health ${health(PLEDGE, NORMAL, LOAN).toFixed(3)}`,
  );
  await loanAt(lockedBorrower, DOOR, `${lockedBorrower.name}: the same loan, through the lock`);
  // Each liquidator brings its own XLM, straight to the pool: that leaves no debt, so it needs no price.
  for (const [l, pool] of [
    [plainLiquidator, PLAIN],
    [lockedLiquidator, POOL],
  ] as const)
    await setup(
      chain.invoke(
        l.key,
        pool,
        "submit",
        args(l, { address: xlm, amount: OWN * UNIT, request_type: RequestType.SupplyCollateral }),
      ),
      `${l.name}: its own 2,000 XLM`,
    );

  const collateral = async (pool: string, who: Wallet) => {
    const { collateral: c } = await chain.view<{
      collateral: Map<number, bigint> | [number, bigint][] | Record<string, bigint>;
    }>(pool, "get_positions", { address: who.address });
    const pairs = c instanceof Map ? [...c] : Array.isArray(c) ? c : Object.entries(c);
    return String(pairs.find(([k]) => Number(k) === 0)?.[1] ?? 0n); // XLM is reserve 0
  };
  const before = { plain: await collateral(PLAIN, plainBorrower), locked: await collateral(POOL, lockedBorrower) };

  // ---------------------------------------------------------------- the false crash
  const round = async (feed: string, asset: string, price: bigint) => {
    const [{ timestamp }] = await chain.view<{ timestamp: bigint }[]>(feed, "prices", {
      asset: stellarAsset(asset),
      records: 1,
    });
    const now = BigInt(await chainTime(chain)),
      ts = now > timestamp ? now : timestamp + 1n;
    const name =
      feed === there.price_source ? "the pools' own source" : feed === further[0] ? "second source" : "third source";
    return setup(
      chain.invoke(publisher.key, feed, "set_price", { asset: stellarAsset(asset), price, timestamp: ts }),
      `${name}: ${asset === xlm ? `XLM ${Number(price) / 1e14}` : "sUSDC 1"}`,
    );
  };
  /** A fresh round in every source: only the pools' own one says XLM fell. */
  const crash = async () => {
    for (const f of sources) {
      await round(f, xlm, f === there.price_source ? LOW : NORMAL);
      await round(f, usdc, DOLLAR);
    }
  };
  console.log("\nthe false crash: only the pools' own source says XLM fell 20%");
  await crash();
  console.log(`  health at the false price: ${health(PLEDGE, LOW, LOAN).toFixed(3)}`);

  /** Starts a liquidation of `user` with the largest percent Blend accepts. Anyone may: it is the pool's own call. */
  async function start(by: Wallet, pool: string, user: Wallet): Promise<number> {
    const a = (percent: number) => ({ auction_type: 0, user: user.address, bid: [usdc], lot: [xlm], percent });
    for (let p = 100; p >= 1; p--) {
      try {
        await chain.simulate(
          await chain.build(by.address, await chain.callOp(pool, "new_auction", a(p))),
          "new_auction",
        );
      } catch {
        continue;
      }
      return (
        await setup(
          chain.invoke(by.key, pool, "new_auction", a(p)),
          `${by.name}: the pool starts a liquidation of ${p}% of ${user.name}`,
        )
      ).ledger;
    }
    throw new Error(`the pool starts no liquidation of ${user.name}`);
  }
  const at = Math.max(
    await start(plainLiquidator, PLAIN, plainBorrower),
    await start(lockedLiquidator, POOL, lockedBorrower),
  );
  while ((await chain.server.getLatestLedger()).sequence < at + WAIT) await new Promise((r) => setTimeout(r, 3_000));
  await crash(); // fresh rounds again, still only the pools' own source low

  const fillArgs = (l: Wallet, user: Wallet) => args(l, { address: user.address, amount: 100n, request_type: FILL });
  const step = (s: string, expected: string, sent: Sent, observed: string) => {
    const e = { step: s, expected, answer: answerOf(sent), observed, tx: entry(sent) };
    rec.steps.push(e);
    save();
    console.log(`${s}\n  ${e.answer}: ${observed}  ${e.tx.link}`);
  };
  const taken = await chain.invoke(plainLiquidator.key, PLAIN, "submit", fillArgs(plainLiquidator, plainBorrower));
  await settled(chain, taken.ledger);
  const plainAfter = await collateral(PLAIN, plainBorrower);
  check(
    taken.ok && answerOf(taken) === "Done" && BigInt(plainAfter) < BigInt(before.plain),
    `the plain fill came to ${answerOf(taken)}`,
  );
  step(
    "Without the lock: only the pools' own source says XLM fell 20%. A liquidator takes over the borrower's debt and fills the whole auction",
    "the liquidator takes part of the borrower's XLM",
    taken,
    `the borrower's XLM collateral went from ${before.plain} to ${plainAfter} units`,
  );

  // Signed for the lock's call and the pool's call inside it. The dry run of a refused fill signs no pool call, which the lock makes and then undoes.
  const fa = fillArgs(lockedLiquidator, lockedBorrower),
    room = await allowanceLike(chain, lockedLiquidator.address, DOOR, [{ fn: "submit", args: fa }]);
  const refused = await chain.submit(
    await signWith(chain, lockedLiquidator.key, DOOR, "submit", fa, room, undefined, 0, true, POOL),
  );
  await settled(chain, refused.ledger);
  const lockedAfter = await collateral(POOL, lockedBorrower);
  check(
    refused.ok && answerOf(refused).startsWith("Refused") && lockedAfter === before.locked,
    `the locked fill came to ${refused.ok ? "" : "FAILED "}${answerOf(refused)}`,
  );
  step(
    "With lock v3: the same false price, the same fill through the lock",
    "refused, the borrower keeps the collateral",
    refused,
    `the lock answers ${answerOf(refused)}: the borrower's XLM collateral is still ${lockedAfter} units`,
  );

  // ---------------------------------------------------------------- the price comes back
  console.log("\nthe price comes back");
  for (const f of sources)
    await setup(chain.invoke(publisher.key, f, "stage", { bad: false }), "normal prices again, 20 rounds");
  rec.borrower_collateral = {
    plain: { before: before.plain, after_fill: plainAfter, after_price_back: await collateral(PLAIN, plainBorrower) },
    locked: {
      before: before.locked,
      after_fill: lockedAfter,
      after_price_back: await collateral(POOL, lockedBorrower),
    },
  };
  // The auction the false price started stays open until 500 ledgers have passed. Asked, not sent:
  const sim = await chain
    .simulate(await chain.build(lockedLiquidator.address, await chain.callOp(DOOR, "submit", fa)), "later fill")
    .then(
      (s) => s,
      (e) => e as Error,
    );
  rec.later =
    sim instanceof Error
      ? `the dry run fails: ${sim.message.split("\n")[0].slice(0, 200)}`
      : `the dry run answers ${answerOf({ ok: true, value: (await chain.spec(DOOR)).funcResToNative("submit", sim.result!.retval) } as Sent)}`;
  rec.finished_at = new Date().toISOString();
  save();
  console.log(`\nlater, with every source agreeing again and the auction still open: ${rec.later}`);
  const wrong = story(rec);
  console.log(wrong.length ? `WRONG: ${wrong.join("; ")}` : `done. ${RECORD}`);
}
