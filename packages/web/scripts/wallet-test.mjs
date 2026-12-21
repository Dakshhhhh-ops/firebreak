// Signs and sends real testnet transactions through the site with a throwaway key.
// The wallet list, the Rabet module and the site's own code are the real ones. Only the Rabet extension is replaced, by a signer in this process.
// The key lives in memory only. Needs a network connection; uses its own feed and policy engine, not the shared ones.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";
import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import { Chain, contract, deployOp, stellarAsset } from "../../sdk/src/index.ts";

const web = fileURLToPath(new URL("..", import.meta.url));
// FIREBREAK_DEPLOYMENTS points at a trial deployment, as in scripts/lib.ts.
const dir = process.env.FIREBREAK_DEPLOYMENTS ?? fileURLToPath(new URL("../../../deployments", import.meta.url));
const deployment = JSON.parse(readFileSync(`${dir}/testnet.json`));
const { pool, guardian, token_ustry: token, test_feed, policy_engine } = deployment.contracts;
const target = { pool: pool.id, asset: token.id };

const chain = new Chain();
await chain.assertTestnet();
const key = Keypair.random(), me = key.publicKey();
const visitor = Keypair.random();
const ok = (what) => console.log(`ok  ${what}`);

// ---- a feed and an engine that belong to the throwaway key
assert((await fetch(`https://friendbot.stellar.org/?addr=${me}`)).ok, "friendbot");
const wasm = (f) => contract.Spec.fromWasm(readFileSync(`${dir}/wasm/${f}.wasm`));
const deploy = async (file, hash, args) =>
  String((await chain.send(key, deployOp(me, hash, randomBytes(32), wasm(file).funcArgsToScVals("__constructor", args)), file)).value);
const feed = await deploy("thin_market_oracle", test_feed.wasm_sha256, { admin: me, base: { tag: "Other", values: ["USD"] }, decimals: 14, resolution: 300 });
const engine = await deploy("firebreak_policy", policy_engine.wasm_sha256, { dao: me, guardian: guardian.id });
let ts = BigInt(Math.floor(Date.now() / 1000) - 300);
const setPrice = (p) => chain.invoke(key, feed, "set_price", { asset: stellarAsset(token.id), price: p, timestamp: ts++ });
const NORMAL = 10n ** 14n, BAD = 10n ** 16n;
for (let i = 0; i < 4; i++) await setPrice(NORMAL);
await chain.invoke(key, engine, "set_policy", { ...target, policy: {
  feed, feed_asset: stellarAsset(token.id), records: 12, min_history: 3, max_dev_bps: 2000, max_age: 3600n, refs: [], ref_max_dev_bps: 1000, require_ref: false,
  level: 2, min_hold_ledgers: 1, normal_rounds: 1, band_bps: 500 } });
ok("throwaway feed and engine deployed");

// ---- the site, pointed at them
const server = await createServer({ root: web, server: { port: 0 }, logLevel: "error" });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch();
let reject = false;

async function open(signer, deploymentJson) {
  const page = await browser.newPage();
  page.setDefaultTimeout(90_000);
  page.on("pageerror", (e) => console.error("page error:", e.message));
  await page.exposeFunction("__sign", (xdr, network) => {
    assert.equal(network, "testnet");
    if (reject) return null;
    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET);
    tx.sign(signer);
    return tx.toXDR();
  });
  await page.addInitScript((publicKey) => {
    window.rabet = {
      connect: async () => ({ publicKey }),
      sign: async (xdr, network) => { const s = await window.__sign(xdr, network); if (!s) throw new Error("User rejected the request"); return { xdr: s }; },
    };
  }, signer.publicKey());
  if (deploymentJson) await page.route("**/generated/deployment.json*", (r) => r.fulfill({ contentType: "text/javascript", body: `export default ${JSON.stringify(deploymentJson)}` }));
  await page.goto(`${base}#/live`);
  await page.waitForSelector(".status");
  return page;
}
async function pickRabet(page, section) {
  await page.locator(`section[aria-labelledby=${section}]`).getByRole("button", { name: "Connect a testnet wallet" }).click();
  await page.getByText("Rabet", { exact: true }).click();
  await page.getByText(`Wallet ${me.slice(0, 4)}`).or(page.getByText("Connected as")).first().waitFor();
}
const lastHash = async (scope) => (await scope.locator("a.mono").first().getAttribute("title")).replace("Transaction ", "");
/** The transaction the page links to must be on the network, sent by our key. */
async function sentBy(signer, hash) {
  const tx = await chain.lookup(hash);
  assert.equal(TransactionBuilder.fromXDR(tx.raw.envelopeXdr, Networks.TESTNET).source, signer.publicKey());
  return tx;
}

try {
  const fake = structuredClone(deployment);
  fake.accounts.dao = me;
  fake.contracts.policy_engine.id = engine;
  delete fake.sandbox;
  const page = await open(key, fake);
  const answer = page.locator(".answer-box");
  const press = async (name, expected) => {
    await page.locator("button:enabled", { hasText: name }).first().click();
    await answer.filter({ hasText: expected }).waitFor();
  };

  await pickRabet(page, "ask");
  ok("wallet connected through the wallet list");
  await press("Trigger the stop", "NotTripped");
  ok("a normal price is refused before the wallet is asked");

  await setPrice(BAD);
  // Prepared while the contract would accept, sent when it no longer does. This is how the visitor's loan is sent after the stop.
  await page.exposeFunction("__pricesBack", async () => { await setPrice(NORMAL); });
  const failed = await page.evaluate(async ([engine, me, pool, asset]) => {
    const c = await import("/src/lib/chain.ts"), args = [c.addr(pool), c.addr(asset)];
    const sim = await c.dryRun(me, engine, "trigger", args);
    await window.__pricesBack();
    return c.submit(me, engine, "trigger", args, () => {}, sim);
  }, [engine, me, pool.id, token.id]);
  assert.deepEqual([failed.ok, failed.code], [false, 3]);
  await sentBy(key, failed.hash);
  ok(`a call that is no longer allowed fails on the network with error 3: ${failed.hash}`);

  await setPrice(BAD);
  reject = true;
  await press("Trigger the stop", "That didn't work");
  reject = false;
  assert.equal(await chain.view(engine, "incident_count"), 0);
  ok(`declining in the wallet sends nothing; the page says "${await answer.locator("p").innerText()}"`);

  await press("Trigger the stop", "is on testnet");
  let hash = await lastHash(answer);
  assert((await sentBy(key, hash)).ok);
  assert.equal((await chain.view(engine, "open_incident", target)).id, 1);
  ok(`trigger signed and sent: ${hash}`);

  await press("Close an incident by hand", "resolve");
  hash = await lastHash(answer);
  assert((await sentBy(key, hash)).ok);
  assert.equal((await chain.view(engine, "incident", { id: 1 })).outcome, 2);
  ok(`owner's call signed and sent: ${hash}`);

  // The guardian belongs to the real DAO, so it must turn this engine away.
  await press("Switch to Active", "GuardianNotReady");
  ok("an engine the guardian doesn't know can't go Active");
  await page.close();

  if (deployment.sandbox) {
    const p = await open(visitor, deployment);
    const step = async (id, button, tone = "good") => {
      const li = p.locator("ol.try > li").filter({ hasText: id });
      await li.locator("button:enabled", { hasText: button }).click();
      await li.locator(`p.${tone}, p.bad`).waitFor();
      assert.equal(await li.locator("p.bad").count(), 0, `${id}: ${await li.locator("p.bad").allInnerTexts()}`);
      const h = await lastHash(li);
      ok(`${id}: ${await li.locator("p.good").innerText()} ${h}`);
      return h;
    };
    await pickRabet(p, "attack");
    await step("Get free test XLM", "Fund");
    if (await p.getByText("New borrowing is stopped.").first().isVisible()) {
      await step("Bring the price back", "Publish");
      await step("Reopen the pool", "Reopen");
    }
    await step("Ask to borrow", "Publish");
    await step("Fake the price", "Publish");
    await step("Pull the stop", "Trigger");
    const loan = await sentBy(visitor, await step("Send the loan anyway", "Send"));
    assert.equal(loan.ok, false);
    await step("Bring the price back", "Publish");
    await step("Reopen the pool", "Reopen");
    assert((await chain.view(deployment.sandbox.contracts.pool.id, "get_config")).status <= 1);
    ok("the visitors' pool lends again");
  } else console.log("--  no sandbox in deployments/testnet.json, so the visitor's attack was not run");
} finally {
  await browser.close();
  await server.close();
}
