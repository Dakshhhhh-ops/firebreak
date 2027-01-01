// Puts on the test network, once, what every visitor of the page "Open your own pool" shares: the pretend dollar, the pretend BLND, and Blend's pool factory with its insurance fund.
//   node scripts/own-pool.ts        writes deployments/testnet-own.json
// One new wallet makes all of it. At the end the ledger takes every right from its key (weight 0), and the key is thrown away. So nobody, we included, can change it, print money or switch it off afterwards.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  Asset,
  Chain,
  Keypair,
  Operation,
  PASSPHRASE,
  TESTNET_BID,
  TransactionBuilder,
  deployOp,
  sha256,
  type Args,
  type Sent,
} from "../packages/sdk/src/index.ts";
import { DEPLOYMENTS, ROOT, creationOf, fund, saveRecord, txLink } from "./lib.ts";
import { UNIT, createOp, patiently } from "./door-lib.ts";

/** The exchange pool behind the insurance is this many times as large as one pool needs, so no visitor can push its price far. One pool then needs a hundred-thousandth of its 100 shares. */
const POOLS = 100_000n;
/** What 500 shares of the real fund held on 27 December 2026 (packages/census/snapshots/census-2026-12-27.json). Same numbers as in new-pool.ts. */
const NEEDS = { sBLND: 373_103n, sUSDC: 675n };
/** XLM for one. The faucet gives a key 10,000 XLM, so it would take many thousands of keys to buy either offer up. */
const PRICE = { sUSDC: "0.01", sBLND: "0.001" };
/** In tokens, for each of the two offers. One offer on Stellar's exchange can't hold more than 922 billion. */
const FOR_SALE = "800000000000";

const chain = new Chain(),
  key = Keypair.random(),
  maker = key.publicKey();
const wasm = (path: string) => readFileSync(join(ROOT, path)),
  saltOf = (what: string) => Buffer.from(sha256(Buffer.from(what)), "hex");
const transactions: { what: string; hash: string }[] = [];
async function step(what: string, send: () => Promise<Sent>): Promise<Sent> {
  const sent = await patiently(send);
  transactions.push({ what, hash: sent.hash });
  console.log(`${what.padEnd(44)} ${txLink(sent.hash)}`);
  return sent;
}
const create = async (what: string, path: string, args: Args = {}) =>
  String((await step(what, () => chain.send(key, createOp(maker, wasm(path), saltOf(what), args), what))).value);

await chain.assertTestnet();
await patiently(() => fund(chain, maker));
const [USDC, BLND] = ["sUSDC", "sBLND"].map((code) => new Asset(code, maker)),
  [usdc, blnd] = [USDC, BLND].map((a) => a.contractId(PASSPHRASE));
for (const asset of [USDC, BLND])
  await step(`issue ${asset.code}`, () => chain.send(key, Operation.createStellarAssetContract({ asset }), asset.code));
const insurance_shares = await create("create the exchange pool for the insurance", "deployments/wasm/comet.wasm");
await step("put sBLND and sUSDC in, for 100 shares", () =>
  chain.invoke(key, insurance_shares, "init", {
    controller: maker,
    tokens: [blnd, usdc],
    weights: [8_000_000n, 2_000_000n],
    balances: [NEEDS.sBLND, NEEDS.sUSDC].map((n) => n * UNIT * POOLS),
    swap_fee: 30_000n,
  }),
);
// The factory and the fund each need the other's address. An address depends on the wallet and the salt, not on the code.
const what = "create Blend's insurance fund",
  backstop = creationOf(
    (await chain.build(maker, deployOp(maker, "00".repeat(32), saltOf(what), []), "0")).toXDR(),
  )!.id;
const pool_factory = await create("create Blend's pool factory", "vendor/blend-v2/pool_factory.wasm", {
  pool_init_meta: { backstop, blnd_id: blnd, pool_hash: Buffer.from(sha256(wasm("vendor/blend-v2/pool.wasm")), "hex") },
});
const insurance_fund = await create(what, "vendor/blend-v2/backstop.wasm", {
  backstop_token: insurance_shares,
  emitter: maker,
  blnd_token: blnd,
  usdc_token: usdc,
  pool_factory,
  drop_list: [],
});
if (insurance_fund !== backstop) throw new Error(`the fund is ${insurance_fund}, but the factory was told ${backstop}`);
await step("offer both tokens for sale, lock the key", () =>
  chain.deliver(async () => {
    const tx = new TransactionBuilder(await chain.server.getAccount(maker), {
      fee: String(TESTNET_BID),
      networkPassphrase: PASSPHRASE,
    }).setTimeout(300);
    for (const selling of [USDC, BLND])
      tx.addOperation(
        Operation.manageSellOffer({
          selling,
          buying: Asset.native(),
          amount: FOR_SALE,
          price: PRICE[selling.code as keyof typeof PRICE],
        }),
      );
    tx.addOperation(Operation.setOptions({ masterWeight: 0, lowThreshold: 1, medThreshold: 1, highThreshold: 1 }));
    const ready = tx.build();
    ready.sign(key);
    return ready;
  }, "manageSellOffer, setOptions"),
);

saveRecord(
  {
    network: "testnet",
    made_at: new Date().toISOString(),
    issuer: maker,
    note: "Test tokens, worth nothing, and our own copy of Blend's factory and insurance fund. The key that made them has no rights any more (weight 0 on the ledger).",
    contracts: {
      xlm: Asset.native().contractId(PASSPHRASE),
      usdc,
      blnd,
      pool_factory,
      insurance_fund,
      insurance_shares,
    },
    /** What one pool needs, in the smallest unit of a share, and about how many tokens those shares cost. */
    insurance: {
      shares: String((100n * UNIT) / POOLS),
      needs: { sBLND: Number(NEEDS.sBLND), sUSDC: Number(NEEDS.sUSDC) },
    },
    transactions,
  },
  join(DEPLOYMENTS, "testnet-own.json"),
);
