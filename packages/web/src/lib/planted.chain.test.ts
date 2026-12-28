// What a visitor signs, for which network, and what the page makes of the answer.
// Tests for the mistakes that Stryker planted and that no other test noticed: eval/planted-bugs/README.md
import {
  Account,
  Keypair,
  Networks,
  rpc,
  scValToNative,
  SorobanDataBuilder,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { POLICY_ERROR } from "../../../sdk/src/firebreak";

const kit = vi.hoisted(() => ({ init: vi.fn(), authModal: vi.fn(), signTransaction: vi.fn() }));
vi.mock("@creit.tech/stellar-wallets-kit/sdk", () => ({ StellarWalletsKit: kit }));
vi.mock("@creit.tech/stellar-wallets-kit/modules/utils", () => ({ defaultModules: () => ["the wallets"] }));
vi.mock("@creit.tech/stellar-wallets-kit/types", () => ({ Networks: { TESTNET: "the kit's name for testnet" } }));

const POOL = "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO",
  TOKEN = "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA";
const visitor = Keypair.random(),
  WHO = visitor.publicKey();
const seven = xdr.ScVal.scvU32(7);
const simulated = (latestLedger = 1) => ({
  _parsed: true,
  id: "1",
  latestLedger,
  minResourceFee: "1000",
  transactionData: new SorobanDataBuilder(),
  events: [],
  result: { auth: [], retval: seven },
});

/** The node. Each test changes the answers it is about. */
const node = {
  getNetwork: vi.fn(),
  getAccount: vi.fn(),
  simulateTransaction: vi.fn(),
  sendTransaction: vi.fn(),
  pollTransaction: vi.fn(),
  getTransaction: vi.fn(),
};
/** What the calls of a transaction reported, a list for each. */
const EVENTS = { contractEventsXdr: [["paid"], ["lent"]] };
let page: typeof import("./chain"), stages: string[];
const say = (s: string) => {
  stages.push(s);
};
beforeEach(async () => {
  for (const [name, answer] of Object.entries(node))
    vi.spyOn(rpc.Server.prototype, name as "getAccount").mockImplementation(answer.mockReset());
  node.getNetwork.mockResolvedValue({ passphrase: Networks.TESTNET });
  node.getAccount.mockImplementation(async (id: string) => new Account(id, "7"));
  node.simulateTransaction.mockResolvedValue(simulated());
  node.sendTransaction.mockResolvedValue({ status: "PENDING", hash: "abc" });
  node.pollTransaction.mockResolvedValue({ status: "SUCCESS", ledger: 1, returnValue: seven, events: EVENTS });
  for (const f of Object.values(kit)) f.mockReset();
  kit.signTransaction.mockImplementation(async (envelope: string) => {
    const tx = TransactionBuilder.fromXDR(envelope, Networks.TESTNET);
    tx.sign(visitor);
    return { signedTxXdr: tx.toXDR() };
  });
  stages = [];
  vi.resetModules(); // the page remembers the last ledger, the wallet and its keys
  page = await import("./chain");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** What the network says when `by` fails with this number. */
const errorOf = (code: number, by = POOL) =>
  xdr.DiagnosticEvent.fromJson({
    in_successful_contract_call: false,
    event: {
      ext: "v0",
      contract_id: by,
      type: "diagnostic",
      body: {
        v0: {
          topics: [{ symbol: "error" }, { error: { contract: code } }],
          data: { string: "failing with contract error" },
        },
      },
    },
  } as never);

/** A clock of its own, so that waiting takes no time. */
async function timed<T>(run: () => Promise<T>) {
  vi.useFakeTimers({ now: 0 });
  let out: { value?: T; error?: any } | undefined;
  run().then(
    (value) => {
      out = { value };
    },
    (error) => {
      out = { error };
    },
  );
  for (let i = 0; i < 1000 && !out; i++) await vi.advanceTimersToNextTimerAsync();
  const seconds = Date.now() / 1000;
  vi.useRealTimers();
  if (!out) throw new Error("it never came to an end");
  return { ...out, seconds };
}
const sent = (n = 0) => node.sendTransaction.mock.calls[n][0] as Transaction;
/** The contract, the function and the arguments that a transaction calls. */
const callOf = (tx: Transaction) => {
  const [operation, ...more] = tx.operations;
  if (
    more.length ||
    operation.type !== "invokeHostFunction" ||
    operation.func.type !== "hostFunctionTypeInvokeContract"
  )
    throw new Error("not one call of a contract");
  const { contractAddress, functionName, args } = operation.func.invokeContract;
  return [scValToNative(xdr.ScVal.scvAddress(contractAddress)), functionName.toString(), ...args.map(scValToNative)];
};
const signedBy = (tx: Transaction, key: string) =>
  tx.signatures.length === 1 &&
  Keypair.fromPublicKey(key).verify(tx.hash() as Buffer, tx.signatures[0].signature as never);

// ---- which network, which contract, which amounts

test("the wallet is asked for the visitor's own request, on testnet, and exactly that is sent", async () => {
  const requests = [
    { address: TOKEN, amount: 10n ** 20n, request_type: 2 },
    { address: POOL, amount: 5n, request_type: 4 },
  ];
  const r = await page.submit(WHO, POOL, "submit", page.blendRequests(WHO, requests), say);
  expect(r).toEqual({ hash: "abc", ok: true, code: null, by: null, value: 7, inner: [], events: ["paid", "lent"] });
  expect(kit.init.mock.calls).toEqual([[{ modules: ["the wallets"], network: "the kit's name for testnet" }]]);
  expect(kit.signTransaction).toHaveBeenCalledTimes(1);
  expect(kit.signTransaction.mock.calls[0][1]).toEqual({ networkPassphrase: Networks.TESTNET, address: WHO });
  const tx = sent();
  expect([tx.networkPassphrase, tx.source, tx.sequence]).toEqual([Networks.TESTNET, WHO, "8"]);
  expect(callOf(tx)).toEqual([POOL, "submit", WHO, WHO, WHO, requests]);
  expect(signedBy(tx, WHO)).toBe(true);
  expect(stages).toEqual(["Waiting for your wallet to sign", "Sent. Waiting for the next ledger"]);
  expect(node.pollTransaction.mock.calls).toEqual([["abc", { attempts: 40 }]]);
  await page.submit(WHO, POOL, "claim", [], say);
  expect(kit.init).toHaveBeenCalledTimes(1);
});

test("amounts, kinds and addresses have the types that Blend reads", () => {
  const [, , , list] = page.blendRequests(WHO, [{ address: TOKEN, amount: 5n, request_type: 4 }]);
  const fields = xdr.expectUnionVariant(xdr.expectUnionVariant(list, "scvVec").vec![0], "scvMap").map!;
  expect(fields.map(({ key, val }) => [key.type, scValToNative(key), val.type])).toEqual([
    ["scvSymbol", "address", "scvAddress"],
    ["scvSymbol", "amount", "scvI128"],
    ["scvSymbol", "request_type", "scvU32"],
  ]);
  const asset = page.stellarAsset(TOKEN);
  expect([scValToNative(asset), xdr.expectUnionVariant(asset, "scvVec").vec![0].type]).toEqual([
    ["Stellar", TOKEN],
    "scvSymbol",
  ]);
  expect([page.u32(5).type, scValToNative(page.u32(5))]).toEqual(["scvU32", 5]);
});

test("a key of the page signs only for itself, without a wallet, and only on testnet", async () => {
  const key = await page.throwawayKey();
  expect([
    await page.throwawayKey(),
    await page.throwawayKey("visitor"),
    page.isThrowaway(key),
    page.isThrowaway(WHO),
  ]).toEqual([key, key, true, false]);
  const second = await page.throwawayKey("second price");
  expect(second).not.toBe(key);
  expect(node.getNetwork).toHaveBeenCalledTimes(1);
  for (const [n, who] of [key, second].entries()) {
    await page.submit(who, POOL, "stage", [], say);
    expect([sent(n).source, signedBy(sent(n), who)]).toEqual([who, true]);
  }
  expect(kit.signTransaction).not.toHaveBeenCalled();
  expect(stages).toEqual(["Sent. Waiting for the next ledger", "Sent. Waiting for the next ledger"]);
});

test("on another network there is no key, and it asks again after a failure", async () => {
  node.getNetwork.mockResolvedValueOnce({ passphrase: Networks.PUBLIC }).mockRejectedValueOnce(new Error("offline"));
  await expect(page.throwawayKey()).rejects.toThrow("not connected to Stellar's test network");
  await expect(page.throwawayKey()).rejects.toThrow("offline");
  expect(page.isThrowaway(await page.throwawayKey())).toBe(true);
});

test("connecting gives the address that the visitor picked", async () => {
  kit.authModal.mockResolvedValue({ address: WHO });
  expect(await page.connect()).toBe(WHO);
});

// ---- a refusal is not a success

test("a failed transaction is not ok, and its error is named", async () => {
  const refused = errorOf(1206),
    outcome = async (r: object) => {
      node.pollTransaction.mockResolvedValue({ ledger: 1, events: EVENTS, ...r });
      return page.submit(WHO, POOL, "submit", [], say);
    };
  expect(await outcome({ status: "FAILED", returnValue: seven, diagnosticEventsXdr: [refused] })).toEqual({
    hash: "abc",
    ok: false,
    code: 1206,
    by: POOL,
    value: undefined,
    inner: [refused],
    events: [],
  });
  expect(await outcome({ status: "FAILED", diagnosticEventsXdr: [] })).toEqual({
    hash: "abc",
    ok: false,
    code: null,
    by: null,
    value: undefined,
    inner: [],
    events: [],
  });
  expect(await outcome({ status: "FAILED" })).toEqual({
    hash: "abc",
    ok: false,
    code: null,
    by: null,
    value: undefined,
    inner: [],
    events: [],
  });
  expect(await outcome({ status: "SUCCESS", diagnosticEventsXdr: [refused] })).toEqual({
    hash: "abc",
    ok: true,
    code: null,
    by: null,
    value: undefined,
    inner: [refused],
    events: ["paid", "lent"],
  });

  const send = () => page.send(WHO, POOL, "submit", [], say);
  node.pollTransaction.mockResolvedValue({ status: "SUCCESS", ledger: 1, events: EVENTS });
  expect(await send()).toBe("abc");
  node.pollTransaction.mockResolvedValue({ status: "FAILED", ledger: 1, diagnosticEventsXdr: [refused] });
  await expect(send()).rejects.toThrow(/^Transaction abc failed on the network with error 1206\.$/);
  node.pollTransaction.mockResolvedValue({ status: "FAILED", ledger: 1 });
  await expect(send()).rejects.toThrow(/^Transaction abc failed on the network\.$/);
});

test("one that the network did not take, or that never showed up, is an error", async () => {
  const run = () => page.submit(WHO, POOL, "submit", [], say);
  for (const status of ["ERROR", "TRY_AGAIN_LATER"]) {
    node.sendTransaction.mockResolvedValueOnce({ status, hash: "abc" });
    await expect(run()).rejects.toThrow(`The network did not take the transaction (${status}). Try again.`);
  }
  expect(node.pollTransaction).not.toHaveBeenCalled();
  node.pollTransaction.mockResolvedValueOnce({ status: "NOT_FOUND" });
  await expect(run()).rejects.toThrow("Transaction abc has not shown up in a ledger yet.");
});

test("a refusal before anything is sent carries the contract's number", async () => {
  node.simulateTransaction.mockResolvedValue({
    latestLedger: 1,
    error: "HostError: Error(Contract, #1206)\nEvent log",
    events: [errorOf(1206)],
  });
  (await import("./errors")).know("pool", POOL);
  for (const run of [
    () => page.submit(WHO, POOL, "submit", [], say),
    () => page.dryRun(WHO, POOL, "submit", []),
    () => page.simulate(POOL, "submit"),
  ]) {
    const e = await run().catch((x) => x);
    expect([e instanceof page.Refused, e.code, e.message, e.label]).toEqual([
      true,
      1206,
      "Blend refused the loan: new borrowing is stopped.",
      "InvalidPoolStatus (error 1206)",
    ]);
  }
  expect(node.sendTransaction).not.toHaveBeenCalled();
  node.simulateTransaction.mockResolvedValue({ latestLedger: 1, error: `${"x".repeat(300)}\nEvent log` });
  expect((await page.simulate(POOL, "submit").catch((x) => x)).message).toBe("x".repeat(200));
  node.simulateTransaction.mockResolvedValue({ latestLedger: 1, error: "short\nEvent log" });
  expect((await page.simulate(POOL, "submit").catch((x) => x)).message).toBe("short");
});

test("every number of the engine and of Blend has its own words and its own name", async () => {
  const { know } = await import("./errors");
  know("engine", "E");
  know("pool", "P");
  const by = (n: number) => new page.Refused(n, n < 77 ? "E" : "P");
  const words: Record<number, string> = {
    1: "The DAO has not written a policy for this asset.",
    2: "The policy is not valid.",
    3: "The evidence for an emergency isn't there.",
    4: "An incident is already open and the pool is already as strict as the policy asks.",
    5: "There is no open incident to close.",
    6: "The minimum waiting time after the freeze has not passed.",
    7: "The price has not been back to normal for long enough.",
    8: "The emergency stop or the pool refused the change.",
    9: "The emergency stop is not set up for this pool.",
    10: "This pool already has the most policies allowed.",
    11: "The pool's owners have already stopped it, so there is nothing to do.",
    12: "The contract can't judge the price right now. A feed or a second price didn't answer, is too old, or shows too little.",
    13: "Only the pool's owners can close this incident: the second price disagreed with the feed when it opened.",
    14: "Another asset of this pool still looks abnormal or can't be judged, so the pool stays stopped.",
    1205: "Blend refused the loan: the collateral is worth too little.",
    1206: "Blend refused the loan: new borrowing is stopped.",
    77: "Unknown reason: error 77 from the pool.",
  };
  expect(Object.fromEntries(Object.keys(words).map((n) => [n, by(Number(n)).message]))).toEqual(words);
  const label = (n: number) => by(n).label;
  for (const [name, code] of Object.entries(POLICY_ERROR)) expect(label(code)).toBe(`${name} (error ${code})`);
  expect([1205, 77].map(label)).toEqual(["InvalidHf (error 1205)", "Contract error (error 77)"]);
});

// ---- sequence numbers, ledgers and dry runs

test("a node that is behind can't make it use a sequence number twice", async () => {
  const sequence = async (n: number) => {
    await page.submit(WHO, POOL, "submit", [], say);
    return sent(n).sequence;
  };
  expect([await sequence(0), await sequence(1)]).toEqual(["8", "9"]); // the node still says 7
  node.getAccount.mockImplementation(async (id: string) => new Account(id, "20"));
  expect(await sequence(2)).toBe("21");
});

test("an earlier dry run is sent as it was, with a fifth more fee, and no new one is asked for", async () => {
  const sim = await page.dryRun(WHO, POOL, "submit", []);
  const dry = node.simulateTransaction.mock.calls[0][0] as Transaction;
  expect([dry.source, dry.sequence, callOf(dry)]).toEqual([WHO, "1", [POOL, "submit"]]);
  node.simulateTransaction.mockClear();
  await page.submit(WHO, POOL, "submit", [], say, sim);
  expect(node.simulateTransaction).not.toHaveBeenCalled();
  expect(sent().fee).toBe(String(1_000_000 + 1_200));
  await page.submit(WHO, POOL, "submit", [], say);
  expect(node.simulateTransaction).toHaveBeenCalledTimes(1);
});

test("an answer from before the page's last transaction is asked for again, ten times at most", async () => {
  node.pollTransaction.mockResolvedValue({ status: "SUCCESS", ledger: 100, events: EVENTS });
  await page.submit(WHO, POOL, "submit", [], say);
  node.pollTransaction.mockResolvedValue({ status: "SUCCESS", ledger: 90, events: EVENTS });
  await page.submit(WHO, POOL, "submit", [], say, simulated() as never);
  const asked = async (...ledgers: number[]) => {
    node.simulateTransaction.mockReset();
    for (const n of ledgers.slice(0, -1)) node.simulateTransaction.mockResolvedValueOnce(simulated(n));
    node.simulateTransaction.mockResolvedValue(simulated(ledgers.at(-1)!));
    const r = await timed(() => page.simulate(POOL, "price"));
    return [r.value?.ledger, r.value?.value, r.seconds];
  };
  expect(await asked(100)).toEqual([100, 7, 0]);
  expect(await asked(98, 99, 101)).toEqual([101, 7, 2]);
  expect(await asked(99)).toEqual([99, 7, 10]);
}, 30_000);

test("a node that stays busy is given up after ten seconds, and an answer without a value is an error", async () => {
  node.simulateTransaction.mockRejectedValue({ code: -32004 });
  expect(await timed(() => page.simulate(POOL, "price"))).toEqual({ error: { code: -32004 }, seconds: 10 });
  node.simulateTransaction.mockReset().mockResolvedValue({ ...simulated(), result: undefined });
  await expect(page.simulate(POOL, "price")).rejects.toThrow("price returned nothing");
  node.simulateTransaction.mockReset().mockRejectedValue(undefined);
  expect(await page.simulate(POOL, "price").catch((e) => [e])).toEqual([undefined]);
});

test("no question to the node waits longer than 20 seconds", async () => {
  let timeout: unknown;
  vi.spyOn(rpc.Server.prototype, "simulateTransaction").mockImplementation(async function (this: rpc.Server) {
    timeout = this.httpClient.defaults.timeout;
    return simulated() as never;
  });
  await page.simulate(POOL, "price");
  expect(timeout).toBe(20_000);
});

// ---- accounts and the faucet

test("knows whether an account is there, and the time of the newest ledger", async () => {
  expect(await page.exists(WHO)).toBe(true);
  node.getAccount.mockRejectedValue(new Error("Account not found"));
  expect(await page.exists(WHO)).toBe(false);
  node.getTransaction.mockResolvedValue({ status: "NOT_FOUND", latestLedgerCloseTime: "1798390000" });
  expect(await page.ledgerTime()).toBe(1_798_390_000);
  expect(node.getTransaction.mock.calls).toEqual([["0".repeat(64)]]);
});

test("the faucet's answer counts only with a transaction in it", async () => {
  const ask = vi.fn();
  vi.stubGlobal("fetch", ask);
  ask.mockResolvedValue(Response.json({ hash: "f00" }));
  expect(await page.fund("G&A")).toBe("f00");
  expect(ask.mock.calls[0][0]).toBe("https://friendbot.stellar.org/?addr=G%26A");
  expect(ask.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  const answers = [
    () => Response.json({ hash: "f00" }, { status: 500 }),
    () => Response.json({}),
    () => Response.json(null),
    () => new Response("busy"),
    () => {
      throw new TypeError("Failed to fetch");
    },
  ];
  for (const answer of answers) {
    ask.mockImplementation(async () => answer());
    await expect(page.fund(WHO)).rejects.toThrow(
      /^Stellar's faucet, [^.]* doesn't answer right now\. [^.]*\. Try again in a minute\.$/,
    );
  }
});
