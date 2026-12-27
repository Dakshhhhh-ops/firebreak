import { Keypair, Networks, rpc, SorobanDataBuilder } from "@stellar/stellar-sdk";
import { expect, test, vi } from "vitest";
import { assertTestnet, isThrowaway, type Sim, simulate, submit, withHeadroom } from "./chain";

test("the throwaway key is refused on every network but testnet", async () => {
  const on = (passphrase: string) => ({ getNetwork: async () => ({ passphrase }) });
  await expect(assertTestnet(on(Networks.TESTNET))).resolves.toBeUndefined();
  await expect(assertTestnet(on(Networks.PUBLIC))).rejects.toThrow("not connected to Stellar's test network");
  await expect(assertTestnet(on(Networks.FUTURENET))).rejects.toThrow();
  expect(isThrowaway("GAAA")).toBe(false);
});

test("a fifth more resource fee is offered than the dry run asked for", () => {
  const sim = { minResourceFee: "1000", transactionData: new SorobanDataBuilder().setResourceFee(1000) } as unknown as Sim;
  const more = withHeadroom(sim);
  expect(more.minResourceFee).toBe("1200");
  expect(String(more.transactionData.build().resourceFee)).toBe("1200");
  expect(sim.minResourceFee).toBe("1000");
});

test("a network that can't be reached is not called a missing account", async () => {
  const send = () => submit(Keypair.random().publicKey(), "", "stage", [], () => {});
  const net = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
  await expect(send()).rejects.toThrow("Failed to fetch");
  net.mockImplementation(async (_, init) => {
    const { id, method } = JSON.parse(String(init!.body));
    return Response.json({ jsonrpc: "2.0", id, result: method === "getTransaction" ? { status: "NOT_FOUND", latestLedger: 5, latestLedgerCloseTime: "1798390000" } : { entries: [], latestLedger: 5 } });
  });
  await expect(send()).rejects.toThrow("doesn't exist on testnet yet");
  net.mockRestore();
});

test("a node that is too busy is asked again, any other error is not", async () => {
  const ask = vi.spyOn(rpc.Server.prototype, "simulateTransaction");
  ask.mockRejectedValueOnce({ code: -32004, message: "preflight queue full; retry later" }).mockRejectedValueOnce({ code: -32602, message: "bad" });
  await expect(simulate("CA7A3ASKROEQUXMFL5EPOPF2DKZCMP75HAUWJIP2BYPD35ECD6PGSO3Y", "get_config")).rejects.toMatchObject({ code: -32602 });
  expect(ask).toHaveBeenCalledTimes(2);
  ask.mockRestore();
});
