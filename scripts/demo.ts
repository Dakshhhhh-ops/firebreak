// The whole story in one command, on Stellar's test network with new Friendbot wallets: `node demo.ts` at the root (it checks the install, then runs this).
// Two test pools already on the test network, on the same Blend v2 code, with the same tokens and the same loan sizes:
//   the pool without a lock, from deployments/testnet-worst-visitors.json (the one "Try to steal" on the site uses), and
//   the pool behind lock v3, from deployments/testnet-lock-v3.json. Each reads its own copy of the same test price feed.
// Anyone may make those test feeds lie (`stage`), so a new wallet can do it. The demo makes both feeds of both pools lie, asks both for the same
// big loan, sets the prices back, and borrows honestly through lock v3. About 2 minutes.
// `--record` writes deployments/testnet-demo-run.json (or FIREBREAK_DEPLOYMENTS/): hashes and links, no keys, and each transaction to deployments/evidence. Without it a fresh clone stays as it was.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Asset, Operation, PASSPHRASE, RequestType, type Args, type Sent } from "../packages/sdk/src/index.ts";
import { answerOf, settled } from "./door-lib.ts";
import { DEPLOYMENTS, ROOT, keep, saveRecord, txLink } from "./lib.ts";
import { chain, invoke, journal, signLike, step, wallet, type Wallet } from "./new-pool.ts";
import { dollarsOf, refusedForPrice, resultLine, taken } from "./demo-lib.ts";

interface Pair {
  contracts: Record<string, { id: string; wasm_sha256?: string | null }>;
  asset: { code: string; issuer: string };
  loans: { amount: string; usd: number }[];
  collateral: string;
  small_loan: string;
  prices: { normal: number; bad: number };
}
const read = (f: string) => JSON.parse(readFileSync(join(ROOT, "deployments", f), "utf8")) as Pair;
const open = read("testnet-worst-visitors.json"),
  v3 = read("testnet-lock-v3.json");
const need = (ok: unknown, why: string): void => {
  if (!ok) throw new Error(why);
};
need(
  open.loans[0].amount === v3.loans[0].amount &&
    open.collateral === v3.collateral &&
    open.contracts.token_xlm.id === v3.contracts.token_xlm.id &&
    open.contracts.collateral.id === v3.contracts.collateral.id,
  "the two records no longer describe the same loan",
);

const say = (n: number, words: string) => console.log(`\n${n}. ${words}`);
const FILE = join(DEPLOYMENTS, "testnet-demo-run.json");
const steps: { by: string; what: string; hash: string; ok: boolean; link: string }[] = [];
const saving = process.argv.includes("--record");
// With --record every transaction is also saved whole in deployments/evidence, as the other runs are.
journal.keep = (by, what, sent) => {
  if (saving) keep(sent);
  steps.push({ by: by.name, what, hash: sent.hash, ok: sent.ok, link: txLink(sent.hash) });
};
const record: Record<string, unknown> = {
  network: "testnet",
  passphrase: PASSPHRASE,
  command: "node demo.ts",
  started_at: new Date().toISOString(),
  steps,
};

const XLM = open.contracts.token_xlm.id,
  SECURITY = open.contracts.collateral.id;
const pool = { without: open.contracts.open_pool.id, v3: v3.contracts.new_pool.id, lock: v3.contracts.new_lock.id };
const loan = (w: Wallet, borrow: string): Args => ({
  from: w.address,
  spender: w.address,
  to: w.address,
  requests: [
    { address: SECURITY, amount: BigInt(open.collateral), request_type: RequestType.SupplyCollateral },
    { address: XLM, amount: BigInt(borrow), request_type: RequestType.Borrow },
  ],
});
const big = open.loans[0].amount,
  xlm = (stroops: bigint | string) => (Number(stroops) / 1e7).toFixed(2);

// ---------------------------------------------------------------- 1
say(1, "Check that this is Stellar's test network, and that the two pools are what the records say");
await chain.assertTestnet();
const [admin, v3Code] = await Promise.all([chain.view<string>(pool.without, "get_admin"), chain.wasmHash(pool.lock)]);
need(
  admin.startsWith("G"),
  `the pool without a lock has a contract as its admin (${admin}), so it may have a lock now`,
);
need(
  v3Code === v3.contracts.new_lock.wasm_sha256,
  `lock v3's code is ${v3Code}, not ${v3.contracts.new_lock.wasm_sha256}`,
);
console.log(`   Pool without a lock: ${pool.without}. Its admin is a plain account, so nothing checks its prices.`);
console.log(`   Pool with lock v3:   ${pool.v3}, behind lock ${pool.lock} (code sha256 ${v3Code}).`);
console.log(
  `   Both lend test XLM against ${open.asset.code}, a test token. The loan asked of both: ${xlm(big)} XLM for ${xlm(open.collateral)} ${open.asset.code}.`,
);

// ---------------------------------------------------------------- 2
say(2, "Make six new wallets and get each one test money from Stellar's faucet (Friendbot)");
const [thief, honest, a, b, c, d] = await Promise.all(
  ["thief", "honest", "writer A", "writer B", "writer C", "writer D"].map(wallet),
);
console.log(
  `   The thief is ${thief.address}. The honest borrower is ${honest.address}. Four more wallets write the test prices.`,
);
Object.assign(record, { wallets: { thief: thief.address, honest: honest.address } });

// ---------------------------------------------------------------- 3
say(3, `The thief and the honest borrower buy ${open.asset.code}, the token they leave as security, for test XLM`);
const buy = async (w: Wallet, units: string) => {
  const asset = new Asset(open.asset.code, open.asset.issuer);
  await step(w, `get ready to hold ${open.asset.code}`, () =>
    chain.deliver(async () => {
      const tx = await chain.build(w.address, Operation.changeTrust({ asset }));
      tx.sign(w.key);
      return tx;
    }, "changeTrust"),
  );
  await step(w, `buy ${units} ${open.asset.code}`, () =>
    chain.deliver(async () => {
      const tx = await chain.build(
        w.address,
        Operation.manageBuyOffer({ selling: Asset.native(), buying: asset, buyAmount: units, price: "1" }),
      );
      tx.sign(w.key);
      return tx;
    }, "buy"),
  );
};
// The pool without a lock is shared with the site's visitors; if they have taken most of it, writer A lends it test XLM first.
const inPool = await chain.view<bigint>(XLM, "balance", { id: pool.without });
await Promise.all([
  buy(thief, "4"),
  buy(honest, "2"),
  inPool < 2n * BigInt(big)
    ? invoke(a, "lend 9,000 XLM to the pool without a lock, so it has some", pool.without, "submit", {
        from: a.address,
        spender: a.address,
        to: a.address,
        requests: [{ address: XLM, amount: 9_000n * 10_000_000n, request_type: RequestType.Supply }],
      })
    : null,
]);

// ---------------------------------------------------------------- 4 to 6, again if somebody else changes a test price in the middle
const feeds = [
  [a, open.contracts.feed_a.id],
  [b, open.contracts.feed_b.id],
  [c, v3.contracts.feed_a.id],
  [d, v3.contracts.feed_b.id],
] as const;
const stage = (bad: boolean) =>
  Promise.all(
    feeds.map(([w, feed]) =>
      invoke(w, bad ? "make a test price source lie" : "set a test price source back", feed, "stage", { bad }),
    ),
  );
let robbed: Sent | null = null,
  refused: Sent | null = null,
  last = "";
for (let round = 1; !(robbed && refused); round++) {
  need(
    round <= 3,
    `three tries and the test prices kept changing under us (last answer: ${last}). Somebody else is using the pools; try again in a few minutes`,
  );
  if (round > 1)
    console.log(
      `\n   That try met the true price (${last}${last === "contract #1205" ? ": Blend found the security too small at the true price" : ""}): probably another wallet set a test price back in the middle. Writing the false price again.`,
    );
  say(
    4,
    `Fake the price: all four test price sources now say ${open.asset.code} is worth $${open.prices.bad}, not $${open.prices.normal}`,
  );
  await settled(chain, Math.max(...(await stage(true)).map((s) => s.ledger)));
  if (!robbed) {
    say(
      5,
      `The thief asks the pool without a lock for ${xlm(big)} XLM, leaving ${xlm(open.collateral)} ${open.asset.code} (worth $${((open.prices.normal * Number(open.collateral)) / 1e7).toFixed(2)}) as security`,
    );
    const s = await invoke(
      thief,
      "ask the pool without a lock for the big loan",
      pool.without,
      "submit",
      loan(thief, big),
    ).catch((e) => {
      last = String(e?.message ?? e).split("\n")[0];
      return null;
    });
    if (s && taken(s.raw.resultMetaXdr, [pool.without], XLM, thief.address) > 0n) robbed = s;
    else if (s) last = answerOf(s);
  }
  if (!refused) {
    say(6, "The thief sends the same request to lock v3");
    // The lock fails the whole call, so a dry run of it gives nothing to sign. A dry run of a tiny loan does, and the big one is signed with what it reads.
    const tiny = await chain.simulate(
      await chain.build(thief.address, await chain.callOp(pool.lock, "submit", loan(thief, "1000"))),
      "submit",
    );
    const s = await step(thief, "ask lock v3 for the same big loan", async () =>
      chain.submit(await signLike(tiny, thief, pool.lock, loan(thief, big))),
    );
    last = answerOf(s);
    if (refusedForPrice(last)) refused = s;
  }
}
const without = taken(robbed.raw.resultMetaXdr, [pool.without], XLM, thief.address),
  withLock = taken(refused.raw.resultMetaXdr, [pool.v3, pool.lock], XLM, thief.address);
console.log(`   The pool without a lock paid the thief ${xlm(without)} XLM: ${txLink(robbed.hash)}`);
console.log(
  `   Lock v3 refused (${answerOf(refused)}${answerOf(refused) === "contract #8" ? ", NotCovered: at the worst recent price the security does not cover the loan" : ""}). ${xlm(withLock)} XLM moved: ${txLink(refused.hash)}`,
);

// ---------------------------------------------------------------- 7, 8
say(7, "Set all four test price sources back to the true price");
await settled(chain, Math.max(...(await stage(false)).map((s) => s.ledger)));
say(
  8,
  `An honest loan: the honest borrower asks lock v3 for ${xlm(open.small_loan)} XLM against the same security, at the true price`,
);
const fair = await invoke(
  honest,
  "ask lock v3 for a small honest loan",
  pool.lock,
  "submit",
  loan(honest, open.small_loan),
);
const lent = taken(fair.raw.resultMetaXdr, [pool.v3, pool.lock], XLM, honest.address);
need(
  answerOf(fair) === "Done" && lent === BigInt(open.small_loan),
  `the honest loan answered ${answerOf(fair)} and paid ${xlm(lent)} XLM`,
);
console.log(`   Lock v3 let it through: ${xlm(lent)} XLM to the honest borrower: ${txLink(fair.hash)}`);

// ---------------------------------------------------------------- the result
const line = resultLine(dollarsOf(without, open.loans[0]), dollarsOf(withLock, open.loans[0]));
Object.assign(record, {
  pools: { without_lock: pool.without, with_lock_v3: pool.v3, lock_v3: pool.lock, lock_v3_sha256: v3Code },
  theft_without_lock: { hash: robbed.hash, link: txLink(robbed.hash), xlm_taken: xlm(without) },
  same_request_to_lock_v3: {
    hash: refused.hash,
    link: txLink(refused.hash),
    answer: answerOf(refused),
    xlm_taken: xlm(withLock),
  },
  honest_loan_through_lock_v3: {
    hash: fair.hash,
    link: txLink(fair.hash),
    answer: answerOf(fair),
    xlm_lent: xlm(lent),
  },
  dollars: `XLM at the price the record sized the loan with: $${open.loans[0].usd} for ${xlm(open.loans[0].amount)} XLM`,
  result: line,
  finished_at: new Date().toISOString(),
});
if (saving) saveRecord(record, FILE);
console.log(`\nResult, from the transactions above (dollars at the XLM price the loan was sized with): ${line}`);
if (saving) console.log(`Record, with every hash and no key: ${FILE}`);
