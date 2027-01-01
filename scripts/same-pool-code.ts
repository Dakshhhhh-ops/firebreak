// Our test-network pool runs the same pool code as Blend's own pool factory v2 hands to every pool it opens on the main network:
//   node scripts/same-pool-code.ts
// Read-only, no key, no env vars: two getLedgerEntries calls. Exits 1 if the two hashes differ.
import { Address, scValToNative, xdr } from "../packages/sdk/src/index.ts";

const OUR_POOL = "CCKJMFT6ACRIRYIYUN45OATE42KSKWNGKVJWLOPB2RQKP6YYX4LFVC5D"; // deployments/testnet-lock-v3.json, new_pool
// Blend's own list of its main-network contracts, "poolFactoryV2":
// https://github.com/blend-capital/blend-utils/blob/d5bfbaf4fec4df66b35ff52b98b3b2db38a83c9d/mainnet.contracts.json
const BLEND_FACTORY_V2 = "CDSYOAVXFY7SM5S64IZPPPYB4GVGGLMQVFREPSQQEZVIWXX5R23G4QSU";

async function instance(rpc: string, id: string) {
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(id).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const res = await fetch(rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getLedgerEntries",
      params: { keys: [key.toXDR("base64")] },
    }),
  });
  const entry = (await res.json()).result?.entries?.[0];
  if (!entry) throw new Error(`${rpc}: no instance for ${id}`);
  return (xdr.LedgerEntryData.fromXDR(entry.xdr, "base64") as any).contractData.val.instance;
}

const pool = await instance("https://soroban-testnet.stellar.org", OUR_POOL);
const ours = Buffer.from(pool.executable.wasmHash.value).toString("hex");
const factory = await instance("https://mainnet.sorobanrpc.com", BLEND_FACTORY_V2);
// The factory keeps { pool_hash, backstop, blnd_id } under "PoolMeta" and deploys every pool with pool_hash (blend-contracts-v2 pool-factory/src/storage.rs).
const meta = (factory.storage ?? [])
  .map((e: any) => [scValToNative(e.key), scValToNative(e.val)])
  .find(([k]: any) => String(k) === "PoolMeta")?.[1];
if (!meta) throw new Error("no PoolMeta in the factory");
const blends = Buffer.from(meta.pool_hash).toString("hex");
console.log(`our test-network pool ${OUR_POOL}: ${ours}`);
console.log(`Blend's main-network pool factory v2 ${BLEND_FACTORY_V2}, pool_hash: ${blends}`);
console.log(ours === blends ? "SAME pool code" : "DIFFERENT pool code");
process.exit(ours === blends ? 0 : 1);
