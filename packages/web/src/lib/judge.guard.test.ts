import { Networks } from "@stellar/stellar-sdk";
import { expect, test, vi } from "vitest";
import { server } from "./chain";
import { judge, type Judged, type V3 } from "./judge";

const id = (c: string) => ({ id: `C${c.repeat(55)}` });
const d: V3 = {
  contracts: {
    collateral: id("X"),
    token_xlm: id("U"),
    feed_a: id("A"),
    feed_b: id("B"),
    new_pool: id("N"),
    new_lock: id("Q"),
  },
  asset: { code: "sUSTRY", issuer: "G" },
  collateral: "15300323",
  loans: [{ amount: "6124927830" }],
};

test("on a node of the main network the judge wallet makes no key, asks no faucet and signs nothing", async () => {
  vi.spyOn(server, "getNetwork").mockResolvedValue({ passphrase: Networks.PUBLIC } as never);
  const faucet = vi.spyOn(globalThis, "fetch"),
    sent = vi.spyOn(server, "sendTransaction");
  let j: Partial<Judged> = {};
  await judge(d, (news) => (j = { ...j, ...news }));
  expect(j.trouble).toMatch(/not connected to Stellar's test network/);
  expect(j.you).toBeUndefined();
  expect(faucet).not.toHaveBeenCalled();
  expect(sent).not.toHaveBeenCalled();
  expect(j.stage).toBe("over");
});
