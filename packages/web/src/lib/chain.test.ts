import { Address, Keypair, Networks, rpc, scValToNative, SorobanDataBuilder, StrKey, xdr } from "@stellar/stellar-sdk";
import { expect, test, vi } from "vitest";
import doorJson from "../generated/door.json";
import results from "../generated/lockresults.json";
import recorded from "../../test/errors-recorded.json";
import {
  assertTestnet,
  blendRequests,
  dryRun,
  dryRunLike,
  isThrowaway,
  movedTo,
  type Sim,
  simulate,
  submit,
  withHeadroom,
} from "./chain";

test("the throwaway key is refused on every network but testnet", async () => {
  const on = (passphrase: string) => ({ getNetwork: async () => ({ passphrase }) });
  await expect(assertTestnet(on(Networks.TESTNET))).resolves.toBeUndefined();
  await expect(assertTestnet(on(Networks.PUBLIC))).rejects.toThrow("not connected to Stellar's test network");
  await expect(assertTestnet(on(Networks.FUTURENET))).rejects.toThrow();
  expect(isThrowaway("GAAA")).toBe(false);
});

test("a fifth more resource fee is offered than the dry run asked for", () => {
  const sim = {
    minResourceFee: "1000",
    transactionData: new SorobanDataBuilder().setResourceFee(1000),
  } as unknown as Sim;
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
    return Response.json({
      jsonrpc: "2.0",
      id,
      result:
        method === "getTransaction"
          ? { status: "NOT_FOUND", latestLedger: 5, latestLedgerCloseTime: "1798390000" }
          : { entries: [], latestLedger: 5 },
    });
  });
  await expect(send()).rejects.toThrow("doesn't exist on testnet yet");
  net.mockRestore();
});

test("a node that is too busy is asked again, any other error is not", async () => {
  const ask = vi.spyOn(rpc.Server.prototype, "simulateTransaction");
  ask
    .mockRejectedValueOnce({ code: -32004, message: "preflight queue full; retry later" })
    .mockRejectedValueOnce({ code: -32602, message: "bad" });
  await expect(
    simulate("CA7A3ASKROEQUXMFL5EPOPF2DKZCMP75HAUWJIP2BYPD35ECD6PGSO3Y", "get_config"),
  ).rejects.toMatchObject({ code: -32602 });
  expect(ask).toHaveBeenCalledTimes(2);
  ask.mockRestore();
});

test("a call that the dry run refuses borrows what it needs from a tiny one, and the sender signs the real amount", async () => {
  const who = Keypair.random().publicKey(),
    id = StrKey.encodeContract(new Uint8Array(32)),
    loan = (amount: bigint) => blendRequests(who, [{ address: id, amount, request_type: 4 }]);
  const signs = (args: xdr.ScVal[]) =>
    new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          new xdr.InvokeContractArgs({ contractAddress: new Address(id).toScAddress(), functionName: "submit", args }),
        ),
        subInvocations: [],
      }),
    }).toXDR("base64");
  const data = new SorobanDataBuilder().setResources(1_000_000, 100, 200).setResourceFee(1000).build().toXDR("base64");
  let asked = "";
  const net = vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
    const { id: n, params } = JSON.parse(String(init!.body));
    asked = params.transaction;
    return Response.json({
      jsonrpc: "2.0",
      id: n,
      result: {
        transactionData: data,
        minResourceFee: "1000",
        events: [],
        results: [{ auth: [signs(loan(1000n))], xdr: xdr.ScVal.scvVoid().toXDR("base64") }],
        latestLedger: 1e9,
      },
    });
  });
  const sim = await dryRunLike(who, id, "submit", loan(10_001_967_040n), 3, loan(1000n)[3]);
  net.mockRestore();
  expect(Buffer.from(asked, "base64").includes(Buffer.from(loan(1000n)[3].toXDR()))).toBe(true);
  expect(sim.result!.auth.map((a) => a.toXDR("base64"))).toEqual([signs(loan(10_001_967_040n))]);
  const { resources } = sim.transactionData.build();
  expect(
    [resources.instructions, resources.diskReadBytes, resources.writeBytes, sim.minResourceFee].map(Number),
  ).toEqual([6_500_000, 20_100, 5_200, 1_002_000]);
});

test("what a loan paid is read from its own transfers: only that token, and only what came to the borrower", () => {
  // The recorded loan without the lock: 61,249.28 sXLM.
  const { hash } = doorJson.story.steps.find((s) => s.loan === 2 && s.tx.on === doorJson.contracts.open_pool.id)!.tx,
    events = (results as Record<string, { events: string[] }>)[hash].events.map((e) =>
      xdr.ContractEvent.fromXDR(e, "base64"),
    );
  const { args } = events
      .map((e) => ({ args: e.body.v0.topics.map((t) => scValToNative(t)) }))
      .find((e) => e.args[0] === "transfer" && e.args[1] === doorJson.contracts.open_pool.id)!,
    who = args[2];
  expect(movedTo(who, doorJson.contracts.token_xlm.id, events)).toBe(BigInt(doorJson.loans[2].amount));
  expect(movedTo(doorJson.contracts.open_pool.id, doorJson.contracts.token_xlm.id, events)).toBe(
    -BigInt(doorJson.loans[2].amount),
  );
  expect([
    movedTo(who, doorJson.contracts.token_usdc.id, events),
    movedTo(doorJson.contracts.door.id, doorJson.contracts.token_xlm.id, events),
    movedTo(who, doorJson.contracts.token_xlm.id, []),
  ]).toEqual([0n, 0n, 0n]);
});

test("an error of the token is told in the token's words, also if a pool or a lock passed it on. The answers are the test network's own", async () => {
  const ask = async (name: keyof typeof recorded) => {
    const net = vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) =>
      Response.json({
        jsonrpc: "2.0",
        id: JSON.parse(String(init!.body)).id,
        result: { ...recorded[name], latestLedger: 2e9 },
      }),
    );
    const e = await dryRun(Keypair.random().publicKey(), StrKey.encodeContract(new Uint8Array(32)), "submit", []).catch(
      (e: Error) => e,
    );
    net.mockRestore();
    return e as Error;
  };
  const low = await ask("token error 10, asked by a pool"),
    none = await ask("token error 13, passed on by the pool and the lock");
  expect(low).toMatchObject({ code: 10 });
  expect(low.message).not.toContain("policies");
  expect(none).toMatchObject({ code: 13 });
  expect(none.message).not.toContain("incident");
});
