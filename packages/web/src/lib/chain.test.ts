import { Networks } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import { assertTestnet, isThrowaway } from "./chain";

test("the throwaway key is refused on every network but testnet", async () => {
  const on = (passphrase: string) => ({ getNetwork: async () => ({ passphrase }) });
  await expect(assertTestnet(on(Networks.TESTNET))).resolves.toBeUndefined();
  await expect(assertTestnet(on(Networks.PUBLIC))).rejects.toThrow("not connected to Stellar's test network");
  await expect(assertTestnet(on(Networks.FUTURENET))).rejects.toThrow();
  expect(isThrowaway("GAAA")).toBe(false);
});
