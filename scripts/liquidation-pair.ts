// Two liquidation fills at lock v3 on testnet, in front of its own pool, with no change to the lock. Recorded in deployments/testnet-liquidation-v3.json.
//   (a) an honest crash: both test feeds say sUSTRY fell 20%. A liquidator who keeps the debt fills, and the lock lets the fill through.
//   (b) a pushed price: only feed A says sUSTRY fell 20%, feed B still says 1.057. The same kind of fill is refused.
// As in the lock tests in_a_crash_a_liquidator_who_keeps_the_debt_gets_through and a_fill_is_judged_by_what_it_brings (contracts/firebreak-door/src/test/blend.rs).
// The prices are written by the owner of our two test feeds, the deployer of deployments/testnet-lock-v3.json. New wallets from friendbot do the rest.
//   node scripts/liquidation-pair.ts         about 15 minutes, then normal prices again in both feeds
//   node scripts/liquidation-pair.ts check   both recorded fills as Horizon has them, and what the lock returned
// Afterwards anybody can check it, without a key: bash scripts/verify.sh
import { join } from "node:path";
import {
  Asset,
  Chain,
  Keypair,
  Operation,
  PASSPHRASE,
  RequestType,
  TESTNET_BID,
  TransactionBuilder,
  scValToNative,
  stellarAsset,
  xdr,
  type Sent,
} from "../packages/sdk/src/index.ts";
import {
  DEPLOYMENTS,
  allowanceLike,
  chainTime,
  keep,
  loadKeys,
  loadRecord,
  saveRecord,
  signWith,
  type TxEntry,
} from "./lib.ts";
import { CLOSED, NORMAL, UNIT, answerOf, settled, twoPools, type Request } from "./door-lib.ts";
import { pairOf, type WorstRecord } from "./worst-price-log.ts";

const LIQUIDATION_RECORD = join(DEPLOYMENTS, "testnet-liquidation-v3.json");
const V3_RECORD = join(DEPLOYMENTS, "testnet-lock-v3.json");
const LOCK = "CCQLTOYU4SFDXSCOEI7EHPMBRAY5NZRIIERUHCLP2JEYQNFUTNCPUE3Z",
  POOL = "CCKJMFT6ACRIRYIYUN45OATE42KSKWNGKVJWLOPB2RQKP6YYX4LFVC5D";
const XLM_FEB = 16_093_480_931_573n; // what the feeds of the v3 pair say for XLM, as in worst-price.ts
const LOW = (NORMAL * 80n) / 100n; // 20% below 1.057
const FILL = 6; // Blend's FillUserLiquidationAuction
/** Ledgers between the start of an auction and its fill. The lot grows by half a percent each ledger. */
const WAIT = 40;

export interface LiquidationStep {
  step: string;
  expected: string;
  answer: string;
  observed: string;
  tx: TxEntry;
}
export interface LiquidationRecord {
  network: string;
  passphrase: string;
  note: string;
  started_at: string;
  finished_at?: string;
  contracts: Record<"lock" | "pool" | "feed_a" | "feed_b" | "collateral" | "token_xlm", string>;
  prices: { normal: number; low: number; xlm: number };
  wallets: Record<string, string>;
  setup: TxEntry[];
  steps: LiquidationStep[];
  /** The two fills README.md and CLAIMS.md link. */
  passed?: LiquidationStep;
  refused?: LiquidationStep;
}

const chain = new Chain(),
  keys = loadKeys();
await chain.assertTestnet();
function check(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`unexpected: ${what}`);
}
const v3 = loadRecord<WorstRecord>(V3_RECORD)!,
  id = (n: string) => v3.contracts[n].id;
check(id("new_lock") === LOCK && id("new_pool") === POOL, "testnet-lock-v3.json names another lock or pool");
check(
  keys.deployer.publicKey() === v3.accounts.deployer,
  "the deployer key is not the one in testnet-lock-v3.json, which owns the test feeds",
);
check((await chain.view(POOL, "get_admin")) === LOCK, "the lock is not the admin of its pool");
check(
  (await chain.view<{ min_collateral: bigint }>(POOL, "get_config")).min_collateral === CLOSED,
  "the pool is not closed",
);
const [feedA, feedB, ustry, xlm] = ["feed_a", "feed_b", "collateral", "token_xlm"].map(id);
const pair = twoPools(chain, pairOf(v3, "new")),
  { submitArgs } = pair;

const rec: LiquidationRecord = {
  network: "testnet",
  passphrase: PASSPHRASE,
  note: "Lock v3 and its pool from testnet-lock-v3.json, unchanged. Both feeds are our test feeds, not oracles: their owner writes the prices. In the crash both feeds say sUSTRY fell 20%. In the pushed price only feed A, the pool's own source, says so, and feed B says 1.057. Both fills keep the debt they take over.",
  started_at: new Date().toISOString(),
  contracts: { lock: LOCK, pool: POOL, feed_a: feedA, feed_b: feedB, collateral: ustry, token_xlm: xlm },
  prices: { normal: Number(NORMAL) / 1e14, low: Number(LOW) / 1e14, xlm: Number(XLM_FEB) / 1e14 },
  wallets: {},
  setup: [],
  steps: [],
};
const save = () => saveRecord(rec, LIQUIDATION_RECORD);
const setup = async (sending: Promise<Sent>, why: string) => {
  const sent = await sending;
  check(sent.ok, `${why}: ${sent.hash} failed`);
  rec.setup.push(keep(sent, why));
  save();
  console.log(`  ${why.padEnd(60)} ${sent.hash}`);
  return sent;
};
const step = (s: string, expected: string, sent: Sent, observed: string) => {
  const entry = { step: s, expected, answer: answerOf(sent), observed, tx: keep(sent) };
  rec.steps.push(entry);
  save();
  console.log(`${s}\n  ${entry.answer}: ${observed}  ${sent.hash}`);
  return entry;
};

/** One new round in a feed, written by its owner a second after the last one at the earliest. */
const round = async (feed: string, asset: string, price: bigint, why: string) => {
  const [{ timestamp }] = await chain.view<{ timestamp: bigint }[]>(feed, "prices", {
    asset: stellarAsset(asset),
    records: 1,
  });
  const now = BigInt(await chainTime(chain)),
    ts = now > timestamp ? now : timestamp + 1n;
  return setup(
    chain.invoke(keys.deployer, feed, "set_price", { asset: stellarAsset(asset), price, timestamp: ts }),
    why,
  );
};
/** A round in both feeds for both assets. */
const rounds = async (a: bigint, b: bigint, what: string) => {
  await round(feedA, ustry, a, `feed A: sUSTRY ${Number(a) / 1e14}, ${what}`);
  await round(feedB, ustry, b, `feed B: sUSTRY ${Number(b) / 1e14}, ${what}`);
  await round(feedA, xlm, XLM_FEB, "feed A: XLM unchanged");
  await round(feedB, xlm, XLM_FEB, "feed B: XLM unchanged");
};

const buy = (who: Keypair, amount: string) =>
  setup(
    chain.deliver(async () => {
      const asset = new Asset(v3.asset.code, v3.asset.issuer),
        tx = TransactionBuilder.cloneFrom(await chain.build(who.publicKey(), Operation.changeTrust({ asset })), {
          fee: String(TESTNET_BID),
          networkPassphrase: PASSPHRASE,
        })
          .addOperation(
            Operation.manageBuyOffer({ selling: Asset.native(), buying: asset, buyAmount: amount, price: "1" }),
          )
          .build();
      tx.sign(who);
      return tx;
    }, "buy sUSTRY"),
    `${amount} sUSTRY for a new wallet, bought on the exchange`,
  );

const positions = (who: string) =>
  chain.view<{
    liabilities: Map<number, bigint> | Record<string, bigint>;
    collateral: Map<number, bigint> | Record<string, bigint>;
  }>(POOL, "get_positions", { address: who });
const size = (m: Map<number, bigint> | Record<string, bigint>) => (m instanceof Map ? m.size : Object.keys(m).length);
const auction = (user: string) =>
  chain.view(POOL, "get_auction", { auction_type: 0, user }).then(
    () => true,
    () => false,
  );

/** Starts a liquidation of `user`, with the largest percent Blend accepts. */
async function start(by: Keypair, user: string, why: string): Promise<number> {
  const args = (percent: number) => ({ auction_type: 0, user, bid: [xlm], lot: [ustry], percent });
  for (let p = 100; p >= 1; p--) {
    try {
      await chain.simulate(
        await chain.build(by.publicKey(), await chain.callOp(POOL, "new_auction", args(p))),
        "new_auction",
      );
    } catch {
      continue;
    }
    const sent = await setup(
      chain.invoke(by, POOL, "new_auction", args(p)),
      `${why}: the pool starts a liquidation of ${p}%`,
    );
    return sent.ledger;
  }
  throw new Error(`the pool starts no liquidation of ${user}`);
}
const until = async (ledger: number) => {
  while ((await chain.server.getLatestLedger()).sequence < ledger) await new Promise((r) => setTimeout(r, 3_000));
};

/** Both fills as Horizon has them, and what the lock returned, from the network's own result. */
async function horizon(r: LiquidationRecord): Promise<void> {
  for (const [what, s] of [
    ["passed", r.passed!],
    ["refused", r.refused!],
  ] as const) {
    const h = (await (await fetch(`https://horizon-testnet.stellar.org/transactions/${s.tx.hash}`)).json()) as {
      successful: boolean;
      result_xdr: string;
    };
    const got = (await chain.server.getTransaction(s.tx.hash)) as { returnValue?: xdr.ScVal };
    const value = got.returnValue ? JSON.stringify(scValToNative(got.returnValue)) : "no longer at the RPC";
    console.log(
      `\n${what}: ${s.tx.hash}\n  Horizon: successful ${h.successful}, result ${JSON.stringify((xdr.TransactionResult.fromXDR(h.result_xdr, "base64").toJson() as unknown as { result?: unknown }).result).slice(0, 120)}\n  the lock answered ${value} (${s.answer})\n  https://stellar.expert/explorer/testnet/tx/${s.tx.hash}`,
    );
    check(h.successful === true, `${what} did not stand on the ledger`);
  }
}
if (process.argv[2] === "check") {
  await horizon(loadRecord<LiquidationRecord>(LIQUIDATION_RECORD)!);
  process.exit(0);
}

// ---------------------------------------------------------------- wallets
console.log("getting ready");
const [writer, crashed, pushed, liqA, liqB] = await pair.wallets(5, "200");
Object.assign(rec.wallets, {
  borrower_crash: crashed.publicKey(),
  borrower_pushed: pushed.publicKey(),
  liquidator_crash: liqA.publicKey(),
  liquidator_pushed: liqB.publicKey(),
});
save();
for (const f of [feedA, feedB])
  await setup(chain.invoke(writer, f, "stage", { bad: false }), `normal prices in feed ${f === feedA ? "A" : "B"}`);
await Promise.all([buy(crashed, "5"), buy(pushed, "5"), buy(liqA, "40"), buy(liqB, "40")]);

// Each borrower: 27 XLM against 5 sUSTRY, through the lock. At 1.057 that is covered; 20% lower it is not.
const pledge = (n: bigint): Request => ({
  address: ustry,
  amount: n * UNIT,
  request_type: RequestType.SupplyCollateral,
});
const borrow: Request = { address: xlm, amount: 27n * UNIT, request_type: RequestType.Borrow };
for (const b of [crashed, pushed]) {
  const sent = await chain.invoke(b, LOCK, "submit", submitArgs(b, pledge(5n), borrow));
  check(answerOf(sent) === "Done", `the loan came to ${answerOf(sent)}`);
  rec.setup.push(keep(sent, "a borrower: 27 XLM against 5 sUSTRY, through the lock"));
  save();
  console.log(`  a borrower: 27 XLM against 5 sUSTRY ${sent.hash}`);
}
// Each liquidator brings 40 sUSTRY of its own, straight to the pool: that leaves nothing, so it needs no price.
for (const l of [liqA, liqB])
  await setup(chain.invoke(l, POOL, "submit", submitArgs(l, pledge(40n))), "a liquidator's own collateral, 40 sUSTRY");

/** Signed for the lock's call and the pool's call inside it, with room to spare. The dry run of a refused fill records no signature for the pool's call, which the lock makes and then undoes. */
const fill = async (l: Keypair, user: Keypair) => {
  const args = submitArgs(l, { address: user.publicKey(), amount: 100n, request_type: FILL });
  const room = await allowanceLike(chain, l.publicKey(), LOCK, [{ fn: "submit", args }]);
  return chain.submit(await signWith(chain, l, LOCK, "submit", args, room, undefined, 0, true, POOL));
};
const decoded = (s: Sent) => JSON.stringify(s.value, (_k, v) => (typeof v === "bigint" ? String(v) : v));

// ---------------------------------------------------------------- (b) a pushed price
console.log("\n(b) a pushed price: only feed A falls 20%");
await rounds(LOW, NORMAL, "only feed A says it fell");
let at = await start(liqB, pushed.publicKey(), "at the pushed price");
await until(at + WAIT);
await rounds(LOW, NORMAL, "feed B still says 1.057");
const beforeB = await positions(liqB.publicKey());
const refused = await fill(liqB, pushed);
await settled(chain, refused.ledger);
const afterB = await positions(liqB.publicKey());
check(
  refused.ok && answerOf(refused) === "Refused: Abnormal",
  `the pushed fill came to ${refused.ok ? "" : "FAILED "}${answerOf(refused)}`,
);
check(
  size(afterB.liabilities) === 0 && size(beforeB.liabilities) === 0 && (await auction(pushed.publicKey())),
  "the refused fill moved something",
);
rec.refused = step(
  "A pushed price: feed A says sUSTRY fell 20%, feed B says 1.057. A liquidator who keeps the debt fills the whole auction through the lock",
  "refused, nothing moves",
  refused,
  `the lock answers ${decoded(refused)}: the liquidator holds no debt, the auction is still open`,
);

// ---------------------------------------------------------------- (a) an honest crash
console.log("\n(a) an honest crash: both feeds fall 20%");
await rounds(LOW, LOW, "both feeds say it fell");
at = await start(liqA, crashed.publicKey(), "in the crash");
await until(at + WAIT);
await rounds(LOW, LOW, "both feeds still say so");
const passed = await fill(liqA, crashed);
await settled(chain, passed.ledger);
const afterA = await positions(liqA.publicKey());
check(
  passed.ok && answerOf(passed) === "Done",
  `the crash fill came to ${passed.ok ? "" : "FAILED "}${answerOf(passed)}`,
);
check(
  size(afterA.liabilities) > 0 && size(afterA.collateral) > 0 && !(await auction(crashed.publicKey())),
  "the liquidator does not hold the debt and the lot",
);
rec.passed = step(
  "An honest crash: both feeds say sUSTRY fell 20%. A liquidator who keeps the debt fills the whole auction through the lock",
  "lent through: the liquidator takes over the debt and the lot",
  passed,
  `the lock answers ${decoded(passed)}: the liquidator now owes XLM and holds sUSTRY, the auction is gone`,
);

// ---------------------------------------------------------------- afterwards
for (const f of [feedA, feedB])
  await setup(
    chain.invoke(writer, f, "stage", { bad: false }),
    `normal prices in feed ${f === feedA ? "A" : "B"} again`,
  );
rec.finished_at = new Date().toISOString();
save();
await horizon(rec);
