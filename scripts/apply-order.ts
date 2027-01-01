// Recomputes the order of Soroban transactions inside real ledgers and compares it with what the network did. Only reads.
//   node scripts/apply-order.ts testnet|mainnet <first ledger> <count>
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { TransactionBuilder, busy, rpc, xdr } from "../packages/sdk/src/index.ts";

const NET = {
  testnet: { url: "https://soroban-testnet.stellar.org", passphrase: "Test SDF Network ; September 2015" },
  mainnet: { url: "https://mainnet.sorobanrpc.com", passphrase: "Public Global Stellar Network ; September 2015" },
};
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest();
const xor = (a: Buffer, b: Buffer) => a.map((v, i) => v ^ b[i]) as Buffer;

/** The fee without the part that pays for resources. */
const inclusionBid = (env: any, fee: number) =>
  fee - Number((env.v1 ?? env.feeBump?.tx?.innerTx?.v1)?.tx?.ext?.sorobanData?.resourceFee ?? 0);

export interface Placed {
  hash: string;
  key: string;
  stage: number;
  cluster: number;
  bid: number;
  place: number;
}
/** Every Soroban transaction of a ledger: its sort key, where the set put it, and the place at which the network applied it. */
export function soroban(metaXdr: string, passphrase: string): Placed[] {
  const meta = xdr.LedgerCloseMeta.fromXDR(metaXdr, "base64") as any;
  const v = meta.v1 ?? meta.v2;
  const set = v.txSet;
  const setHash = sha(set.toXDR());
  const applied: string[] = v.txProcessing.map((p: any) =>
    Buffer.from((p.result.transactionHash.value ?? p.result.transactionHash) as Uint8Array).toString("hex"),
  );
  const out: Placed[] = [];
  const stages = set.v1TxSet.phases[1]?.parallelTxsComponent?.executionStages ?? [];
  stages.forEach((clusters: any[], stage: number) =>
    clusters.forEach((txs: any[], cluster: number) =>
      txs.forEach((env: any) => {
        const tx = TransactionBuilder.fromXDR(env.toXDR("base64"), passphrase);
        const hash = Buffer.from(tx.hash()).toString("hex");
        out.push({
          hash,
          key: xor(sha(env.toXDR()), setHash).toString("hex"),
          stage,
          cluster,
          bid: inclusionBid(env, Number(tx.fee)),
          place: applied.indexOf(hash),
        });
      }),
    ),
  );
  return out;
}

if (import.meta.filename === resolve(process.argv[1] ?? "")) {
  const [net, first, count] = [process.argv[2] as keyof typeof NET, Number(process.argv[3]), Number(process.argv[4])];
  const server = new rpc.Server(NET[net].url);
  let [ledgers, txs, pairs, asPredicted, higherBidFirst, bidsDiffer, manyStages, wholeOrder] = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let at = first; at < first + count;) {
    const r = await busy(() =>
      server._getLedgers({ startLedger: at, pagination: { limit: Math.min(10, first + count - at) } } as never),
    );
    if (!r.ledgers.length) break;
    for (const l of r.ledgers) {
      const all = soroban((l as any).metadataXdr, NET[net].passphrase);
      ledgers++;
      txs += all.length;
      at = l.sequence + 1;
      // CAP-63: sort inside each cluster, then order the stages by the first transaction of their first cluster
      const byKey = (a: Placed, b: Placed) => (a.key < b.key ? -1 : 1);
      const stages = [...new Set(all.map((t) => t.stage))].map((s) =>
        [...new Set(all.filter((t) => t.stage === s).map((t) => t.cluster))].map((c) =>
          all.filter((t) => t.stage === s && t.cluster === c).sort(byKey),
        ),
      );
      stages.sort((a, b) => byKey(a[0][0], b[0][0]));
      const want = stages.flat(2).map((t) => t.hash);
      const got = [...all].sort((a, b) => a.place - b.place).map((t) => t.hash);
      if (stages.length > 1) manyStages++;
      if (want.join() === got.join()) wholeOrder++;
      // only transactions in the same cluster can touch each other within a stage
      for (const a of all)
        for (const b of all) {
          if (a.stage !== b.stage || a.cluster !== b.cluster || a.key >= b.key) continue;
          pairs++;
          if (a.place < b.place) asPredicted++;
          if (a.bid !== b.bid) {
            bidsDiffer++;
            if (a.bid > b.bid === a.place < b.place) higherBidFirst++;
          }
        }
    }
  }
  console.log({ net, first, ledgers, manyStages, wholeOrder, txs, pairs, asPredicted, bidsDiffer, higherBidFirst });
}
