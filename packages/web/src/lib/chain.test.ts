import { Networks, SorobanDataBuilder } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import { assertTestnet, isThrowaway, type Sim, withHeadroom } from "./chain";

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
