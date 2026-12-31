// Recorded mainnet answers changed on purpose, shared by the tests.
import { readFileSync } from "node:fs";
import {
  nativeToScVal,
  Networks,
  type Operation,
  scValToNative,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { type Recording, replayTransport, type Transport } from "../../census/src/transport";

const pool = JSON.parse(
  readFileSync(new URL("../../web/test/verdict-recorded.json", import.meta.url), "utf8"),
) as Recording;

/** The pool's recording, with the newest XLM price of the feed three times too high. */
export const jumped = (): Transport => {
  const base = replayTransport(pool);
  return {
    ...base,
    rpc: async (url, method, params) => {
      const r = (await base.rpc(url, method, params)) as { results?: { xdr: string }[] };
      if (method !== "simulateTransaction") return r;
      // As packages/web/src/api/verdict.test.ts reads a call.
      const tx = TransactionBuilder.fromXDR((params as { transaction: string }).transaction, Networks.PUBLIC);
      const op = (tx as Transaction).operations[0] as Operation.InvokeHostFunction;
      const call = xdr.expectUnionVariant(op.func, "hostFunctionTypeInvokeContract").invokeContract,
        args = call.args.map(scValToNative);
      if (call.functionName.toString() !== "prices" || String(args[0]) !== "Other,XLM") return r;
      const rounds = scValToNative(xdr.ScVal.fromXDR(r.results![0].xdr, "base64")) as {
        price: bigint;
        timestamp: bigint;
      }[];
      const out = rounds.map((x, i) =>
        nativeToScVal(i ? x : { ...x, price: x.price * 3n }, {
          type: { price: ["symbol", "i128"], timestamp: ["symbol", "u64"] },
        }),
      );
      return { ...r, results: [{ xdr: xdr.ScVal.scvVec(out).toXDR("base64") }] };
    },
  };
};
