// Tests for the mistakes that Stryker planted and that no other test noticed: eval/planted-bugs/README.md
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  Account,
  Address,
  Keypair,
  Operation,
  SorobanDataBuilder,
  contract,
  nativeToScVal,
  xdr,
  type Transaction,
} from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadEvidence } from "../../../scripts/evidence.ts";
import {
  Chain,
  LostTransaction,
  PASSPHRASE,
  SimulationError,
  TESTNET_HORIZON,
  busy,
  deployOp,
  evidenceHash,
  isContractId,
  onChainError,
  sleep,
} from "../src/chain.ts";
import { policyErrorName, readAssets, readHold, readHoldId, readIncident, readOpenIncident } from "../src/firebreak.ts";
import { policyProblems, type PolicyJson } from "../src/policy.ts";
import { handOverSteps } from "../src/proposal.ts";

const MAINNET = "Public Global Stellar Network ; September 2015";
const root = join(import.meta.dirname, "..", "..", "..");
const wasm = (p: string) => readFileSync(join(root, p));
const guardianSpec = contract.Spec.fromWasm(wasm("deployments/wasm/firebreak_guardian.wasm"));
const POOL = "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS";
const GUARDIAN = "CANSYFVMIP7JVYEZQ463Y2I2VLEVNLDJJ4QNZTDBGLOOGKURPTW4A6FQ";
const bump = Operation.bumpSequence({ bumpTo: "5" });

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** A chain whose node gives these answers and no others. */
const chainWith = (answers: object, passphrase?: string) => {
  const chain = new Chain("https://example.invalid", passphrase);
  Object.assign(chain.server, answers);
  return chain;
};

/** Runs with a clock of its own: waiting takes no time, but the seconds are counted. */
async function timed<T>(run: () => Promise<T>): Promise<{ value?: T; error?: Error; seconds: number }> {
  vi.useFakeTimers({ now: 1_000_000_000_000 });
  let out: { value?: T; error?: Error } | undefined;
  run().then(
    (value) => {
      out = { value };
    },
    (error) => {
      out = { error };
    },
  );
  for (let i = 0; i < 3_000 && !out; i++) await vi.advanceTimersToNextTimerAsync();
  const seconds = (Date.now() - 1_000_000_000_000) / 1000;
  vi.useRealTimers();
  if (!out) throw new Error("it never came to an end");
  return { ...out, seconds };
}

describe("nothing is written to another network", () => {
  it("asks the node and looks at its own setting: both must say testnet", async () => {
    const says = (passphrase: string) => ({ getNetwork: async () => ({ passphrase }) });
    await expect(chainWith(says(PASSPHRASE)).assertTestnet()).resolves.toBeUndefined();
    await expect(chainWith(says(MAINNET)).assertTestnet()).rejects.toThrow(
      `refusing to run: network is "${MAINNET}", not testnet`,
    );
    await expect(chainWith(says(PASSPHRASE), MAINNET).assertTestnet()).rejects.toThrow("refusing to run");
    expect(TESTNET_HORIZON).toBe("https://horizon-testnet.stellar.org");
  });
});

describe("calls by name", () => {
  const answered = (value: number) => ({
    simulateTransaction: async () => ({ result: { retval: nativeToScVal(value, { type: "u32" }) } }),
  });

  it("reads the interface of a contract once, from the node it was given", async () => {
    const from = vi.spyOn(contract.Client, "from").mockResolvedValue({ spec: guardianSpec } as never);
    const chain = chainWith({});
    expect(await chain.spec(GUARDIAN)).toBe(guardianSpec);
    expect(await chain.spec(GUARDIAN)).toBe(guardianSpec);
    expect(from.mock.calls).toEqual([
      [{ contractId: GUARDIAN, rpcUrl: "https://example.invalid/", networkPassphrase: PASSPHRASE }],
    ]);
    await chain.spec(POOL);
    expect(from).toHaveBeenCalledTimes(2);
  });

  it("sends the name and the arguments, and translates the answer", async () => {
    vi.spyOn(contract.Client, "from").mockResolvedValue({ spec: guardianSpec } as never);
    const simulate = vi.fn(async (_tx: Transaction) => answered(7).simulateTransaction());
    const chain = chainWith({ simulateTransaction: simulate });
    expect(await chain.view(GUARDIAN, "hold_id", { pool: POOL })).toBe(7);
    const tx = simulate.mock.calls[0][0];
    expect(tx.sequence).toBe("1");
    const wanted = Operation.invokeContractFunction({
      contract: GUARDIAN,
      function: "hold_id",
      args: [new Address(POOL).toScVal()],
    });
    expect(tx.operations).toEqual([Operation.fromXDRObject(wanted)]);
    expect((await chain.callOp(GUARDIAN, "hold_id", { pool: POOL })).toXDR("base64")).toBe(wanted.toXDR("base64"));
  });

  it("says which call failed and with which code of the contract", async () => {
    vi.spyOn(contract.Client, "from").mockResolvedValue({ spec: guardianSpec } as never);
    const refuses = (error: string) =>
      chainWith({ simulateTransaction: async () => ({ error }) })
        .view<never>(GUARDIAN, "hold_id", { pool: POOL })
        .catch((e: SimulationError) => e);
    const error = await refuses("HostError: Error(Contract, #1206)");
    expect(error).toBeInstanceOf(SimulationError);
    expect([error.message, error.code]).toEqual(["hold_id: HostError: Error(Contract, #1206)", 1206]);
    expect((await refuses("HostError: Error(Auth, InvalidAction)")).code).toBeNull();
    expect((await refuses("x".repeat(5_000))).message).toHaveLength("hold_id: ".length + 1_500);
  });

  it("every reader asks its own question", () => {
    const c = { view: (...args: unknown[]) => args } as never;
    const t = { pool: POOL, asset: "A" };
    expect([
      readIncident(c, "E", 3),
      readOpenIncident(c, "E", t),
      readAssets(c, "E", POOL),
      readHold(c, "G", POOL),
      readHoldId(c, "G", POOL),
    ]).toEqual([
      ["E", "incident", { id: 3 }],
      ["E", "open_incident", t],
      ["E", "assets", { pool: POOL }],
      ["G", "hold", { pool: POOL }],
      ["G", "hold_id", { pool: POOL }],
    ]);
    expect(policyErrorName(99)).toBe("error 99");
  });
});

describe("building and signing", () => {
  const signer = Keypair.random();

  it("asks six times for an account that is not found, and once if the node says something else", async () => {
    const failing = (times: number, message: string) => {
      let asked = 0;
      const getAccount = async () => {
        if (++asked <= times) throw new Error(message);
        return new Account(signer.publicKey(), "8");
      };
      return timed(() => chainWith({ getAccount }).build(signer.publicKey(), bump)).then((r) => ({ ...r, asked }));
    };
    const found = await failing(5, "Account not found: G");
    expect([found.value?.sequence, found.asked, found.seconds]).toEqual(["9", 6, 1 + 2 + 3 + 4 + 5]);
    const never = await failing(99, "Account not found: G");
    expect([never.error?.message, never.asked, never.seconds]).toEqual(["Account not found: G", 6, 15]);
    const other = await failing(99, "no such method");
    expect([other.error?.message, other.asked, other.seconds]).toEqual(["no such method", 1, 0]);
  });

  it("signs what the node has simulated, and nothing that needs a restore first", async () => {
    const op = Operation.invokeContractFunction({
      contract: GUARDIAN,
      function: "hold_id",
      args: [new Address(POOL).toScVal()],
    });
    const good = {
      _parsed: true,
      latestLedger: 1,
      minResourceFee: "500",
      transactionData: new SorobanDataBuilder(),
      result: { auth: [], retval: nativeToScVal(0, { type: "u32" }) },
      events: [],
    };
    const node = (simulation: object) =>
      chainWith({
        getAccount: async () => new Account(signer.publicKey(), "8"),
        simulateTransaction: async () => simulation,
      });
    const tx = await node(good).prepare(signer, op, "freeze");
    expect(tx.signatures).toHaveLength(1);
    expect(signer.verify(tx.hash() as Buffer, tx.signatures[0].signature as never)).toBe(true);
    expect(tx.sequence).toBe("9");
    const old = { ...good, restorePreamble: { minResourceFee: "1", transactionData: new SorobanDataBuilder() } };
    await expect(node(old).prepare(signer, op, "freeze")).rejects.toThrow(
      /^freeze: archived entries need a restore first$/,
    );
    await expect(node({ error: "Error(Contract, #6)" }).prepare(signer, op, "freeze")).rejects.toThrow(
      /^freeze: Error\(Contract, #6\)$/,
    );
  });

  it("deploys the code it is told to, from the account it is told to", () => {
    const salt = new Uint8Array(32).fill(7),
      hash = "ab".repeat(32);
    const wanted = Operation.createCustomContract({
      address: new Address(signer.publicKey()),
      wasmHash: Buffer.from(hash, "hex"),
      salt,
      constructorArgs: [],
    });
    expect(deployOp(signer.publicKey(), hash, salt, []).toXDR("base64")).toBe(wanted.toXDR("base64"));
  });
});

describe("sending", () => {
  /** What `submit` looks at. No limit in time unless one is given. */
  const signed = (maxTime?: number) =>
    ({
      hash: () => Buffer.from("ab", "hex"),
      source: "G",
      sequence: "5",
      timeBounds: maxTime === undefined ? undefined : { minTime: "0", maxTime: String(maxTime) },
    }) as never;
  const start = 1_000_000_000;
  const clock = () => Date.now() / 1000;
  /** A node that has applied the transaction `after` seconds from the start, and closes a ledger every second. */
  const node = (after: number, sendTransaction: () => object = () => ({ status: "PENDING" })) => {
    const sent: number[] = [];
    const chain = chainWith({
      sendTransaction: async () => {
        sent.push(clock() - start);
        return sendTransaction();
      },
      getLatestLedger: async () => ({ closeTime: String(clock()) }),
      _getTransaction: async () =>
        clock() - start >= after ? { status: "SUCCESS", ledger: 7 } : { status: "NOT_FOUND" },
      getTransaction: async () => ({ status: "SUCCESS" }),
    });
    return { chain, sent };
  };

  it("looks for 20 seconds before it sends the same one again, 4 if the node had no room", async () => {
    const patient = node(45);
    const r = await timed(() => patient.chain.submit(signed()));
    expect([r.value?.ok, r.value?.ledger, r.value?.hash, r.seconds, patient.sent]).toEqual([
      true,
      7,
      "ab",
      45,
      [0, 20, 40],
    ]);
    const full = node(9, () => ({ status: "TRY_AGAIN_LATER" }));
    expect([(await timed(() => full.chain.submit(signed()))).seconds, full.sent]).toEqual([9, [0, 4, 8]]);
  });

  it("gives a transaction up only when a ledger closed after its time", async () => {
    const late = node(Infinity);
    const r = await timed(() => late.chain.submit(signed(start + 40)));
    expect(r.error).toBeInstanceOf(LostTransaction);
    expect(r.error?.message).toBe('ab expired without being applied; the node\'s last answer was PENDING ""');
    // At 40 the time is not over yet. At 60 it is: nothing is sent any more, but it looks once more.
    expect([late.sent, r.seconds]).toEqual([[0, 20, 40], 80]);

    const lastMoment = node(65);
    expect([(await timed(() => lastMoment.chain.submit(signed(start + 40)))).value?.ok, lastMoment.sent]).toEqual([
      true,
      [0, 20, 40],
    ]);

    const old = node(Infinity);
    const o = await timed(() => old.chain.submit(signed(start - 1)));
    expect([o.error?.message, old.sent]).toEqual(["ab expired without being applied; the node's last answer was ", []]);
  });

  it("waits five minutes for one without a limit, and as long as it takes for one with a limit", async () => {
    const never = node(Infinity);
    const r = await timed(() => never.chain.submit(signed()));
    expect(r.error).not.toBeInstanceOf(LostTransaction);
    expect(r.error?.message).toBe(
      'ab: not seen after 300 s, and it has no time limit; the node\'s last answer was PENDING ""',
    );
    expect(r.seconds).toBe(320);
    expect((await timed(() => node(500).chain.submit(signed(start + 1_000)))).seconds).toBe(500);
  });

  it("stops at an answer that will never change", async () => {
    const bad = node(0, () => ({ status: "ERROR", errorResult: { result: "tx_bad_auth" } }));
    const r = await timed(() => bad.chain.submit(signed()));
    expect([r.error?.message, r.seconds]).toEqual(['send ab: ERROR {"result":"tx_bad_auth"}', 0]);
    const late = node(3, () => ({ status: "ERROR", errorResult: { result: "tx_too_late" } }));
    expect((await timed(() => late.chain.submit(signed()))).value?.ok).toBe(true);
  });

  it("reads the outcome: value, failure, and a second answer from a node that is behind", async () => {
    const seven = nativeToScVal(7, { type: "u32" });
    const outcome = async (raw: object[], parsed: object[]) => {
      let asked = 0;
      const next = (list: object[]) => (list.length > 1 ? list.shift() : list[0]);
      const chain = chainWith({
        _getTransaction: async () => next(raw),
        getTransaction: async () => {
          asked++;
          return next(parsed);
        },
      });
      const { value, seconds } = await timed(() => chain.lookup("ab"));
      return [value!.ok, value!.value, value!.ledger, asked, seconds];
    };
    const [none, good, bad] = [
      { status: "NOT_FOUND" },
      { status: "SUCCESS", ledger: 7 },
      { status: "FAILED", ledger: 8 },
    ];
    expect(await outcome([good], [{ ...good, returnValue: seven }])).toEqual([true, 7, 7, 1, 0]);
    expect(await outcome([good], [{ ...good, returnValue: undefined }])).toEqual([true, undefined, 7, 1, 0]);
    expect(await outcome([bad], [{ ...bad, returnValue: seven }])).toEqual([false, undefined, 8, 1, 0]);
    expect(await outcome([none, none, good], [none, { ...good, returnValue: seven }])).toEqual([true, 7, 7, 2, 3]);
  });

  it("looks for somebody else's transaction for 90 seconds", async () => {
    const r = await timed(() => node(Infinity).chain.lookup("ab"));
    expect([r.error?.message, r.seconds]).toEqual(["ab: not seen on the ledger after 90 s", 90]);
    expect((await timed(() => node(89).chain.lookup("ab"))).value?.ledger).toBe(7);
  });

  it("builds a lost one again, three times in all, and never one that failed for another reason", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const run = async (answers: (Error | object)[]) => {
      const chain = chainWith({});
      let built = 0;
      chain.submit = async (tx) => {
        expect(tx).toBe(`tx ${built}`);
        const a = answers[built - 1];
        if (a instanceof Error) throw a;
        return a as never;
      };
      const make = async () => `tx ${++built}` as never;
      const out = await chain.deliver(make, "freeze").then(
        (value) => ({ value }),
        (error) => ({ error: error.message }),
      );
      return [out, built];
    };
    const [lost, sent] = [new LostTransaction("ab expired"), { ok: true, hash: "cd" }];
    expect(await run([lost, lost, sent])).toEqual([{ value: sent }, 3]);
    expect(said.mock.calls).toEqual([
      ["freeze: ab expired; building it again"],
      ["freeze: ab expired; building it again"],
    ]);
    expect(await run([lost, lost, lost, sent])).toEqual([{ error: "ab expired" }, 3]);
    expect(await run([new Error("send ab: ERROR"), sent])).toEqual([{ error: "send ab: ERROR" }, 1]);
    expect(await run([{ ok: false, hash: "cd" }, sent])).toEqual([
      { error: "freeze: transaction cd failed on-chain" },
      1,
    ]);
  });

  it("sends what it was asked to send, under its own name", async () => {
    const chain = chainWith({});
    const signer = Keypair.random(),
      op = "the call" as never;
    const calls: unknown[] = [];
    chain.callOp = async (...args) => {
      calls.push(args);
      return op;
    };
    chain.prepare = async (...args) => {
      calls.push(args);
      return "the transaction" as never;
    };
    chain.submit = async (tx) => ({ ok: true, hash: tx }) as never;
    expect(await chain.invoke(signer, GUARDIAN, "hold_id", { pool: POOL })).toEqual({
      ok: true,
      hash: "the transaction",
    });
    expect(calls).toEqual([
      [GUARDIAN, "hold_id", { pool: POOL }],
      [signer, op, "hold_id"],
    ]);
  });
});

describe("whose code a contract runs", () => {
  const hash = (getContractInstance: () => unknown) => chainWith({ getContractInstance }).wasmHash(GUARDIAN);

  it("answers with the hash of its own code, or null when there is no contract", async () => {
    expect(
      await hash(async () => ({
        executable: { type: "contractExecutableWasm", wasmHash: { value: Buffer.from("0aff", "hex") } },
      })),
    ).toBe("0aff");
    expect(
      await hash(async () => {
        throw new Error("Contract could not be found");
      }),
    ).toBeNull();
    expect(
      await hash(async () => {
        throw { code: 404, message: "Could not obtain contract instance" };
      }),
    ).toBeNull();
  });

  it("never takes another failure for a missing contract, nor borrowed code for its own", async () => {
    await expect(
      hash(async () => {
        throw new Error("certificate expired");
      }),
    ).rejects.toThrow("certificate expired");
    await expect(hash(async () => ({ executable: { type: "contractExecutableStellarAsset" } }))).rejects.toThrow(
      `${GUARDIAN} has no code of its own, but contractExecutableStellarAsset`,
    );
  });
});

describe("a busy node", () => {
  const failing = (error: unknown, tries?: number) => {
    let asked = 0;
    return timed(() =>
      busy(async () => {
        asked++;
        throw error;
      }, tries),
    ).then((r) => ({ ...r, asked }));
  };

  it("is asked again after 2, 4, 8, 16 and then every 32 seconds", async () => {
    const r = await failing({ code: -32004 }, 7);
    expect([r.asked, r.seconds]).toEqual([7, 2 + 4 + 8 + 16 + 32 + 32]);
    expect((await failing({ code: -32004 })).asked).toBe(12);
  });

  it("is told apart from one that says no", async () => {
    const asked = async (e: unknown) => (await failing(e, 2)).asked;
    for (const e of [
      "fetch failed",
      new Error("read ECONNRESET"),
      new Error("HTTP 502"),
      new Error("HTTP 503"),
      new Error("HTTP 504"),
    ])
      expect([e, await asked(e)]).toEqual([e, 2]);
    for (const e of [{ code: 32004 }, new Error("HTTP 500"), new Error("HTTP 501"), new Error("tx_bad_auth")])
      expect([e, await asked(e)]).toEqual([e, 1]);
  });

  it("waits as long as it is told", async () => {
    expect((await timed(() => sleep(2_500))).seconds).toBe(2.5);
  });
});

it("finds the error among the events, and none where there is none", () => {
  const event = (...topics: xdr.ScVal[]) => {
    const { diagnosticEventsXdr } = loadEvidence(join(root, "deployments", "evidence")).get(failed)!;
    const json = xdr.DiagnosticEvent.fromXDR(diagnosticEventsXdr[0], "base64").toJson() as any;
    json.event.body.v0.topics = topics.map((t) => t.toJson());
    return (xdr.DiagnosticEvent as any).fromJson(json).toXDR("base64");
  };
  const failed = JSON.parse(readFileSync(join(root, "deployments", "testnet.json"), "utf8")).scenario.steps.find(
    (s: { tx: { ok: boolean } }) => !s.tx.ok,
  ).tx.hash;
  const symbol = (s: string) => xdr.ScVal.scvSymbol(s);
  const error = xdr.ScVal.scvError(xdr.ScError.sceContract(6));
  expect(onChainError([event()])).toBeNull();
  expect(onChainError([event(symbol("error"))])).toBeNull();
  expect(onChainError([event(symbol("log"), error)])).toBeNull();
  expect(onChainError([event(symbol("log"), error), event(symbol("error"), error)])).toBe("contract #6");
});

it("takes only contract addresses for contracts", () => {
  expect([POOL, Keypair.random().publicKey(), "", 5, undefined, null, {}].map(isContractId)).toEqual([
    true,
    false,
    false,
    false,
    false,
    false,
    false,
  ]);
});

it("hashes a list of second prices that is left out like an empty one", () => {
  const policy = {
    records: 3,
    min_history: 2,
    max_dev_bps: 750,
    max_age: 600n,
    ref_max_dev_bps: 697,
    require_ref: false,
    level: 2,
    min_hold_ledgers: 360,
    normal_rounds: 2,
    band_bps: 750,
  };
  const evidence = { opened_ts: 5n, resolution: 300n, policy, rounds: [] };
  expect(evidenceHash(evidence)).toBe(evidenceHash({ ...evidence, refs: [] }));
});

describe("what a wrong policy is told", () => {
  const ok: PolicyJson = {
    feed: "FEED",
    feed_asset: { Other: "XLM" },
    records: 19,
    min_history: 9,
    max_dev_bps: 750,
    max_age: 600,
    refs: [],
    ref_max_dev_bps: 690,
    require_ref: false,
    level: 2,
    min_hold_ledgers: 360,
    normal_rounds: 6,
    band_bps: 750,
  };
  const second = (...source: [string, string]) => ({ source: { Chainlink: source }, max_age: 600 });
  const feed = { source: { Sep40: ["FEED", { Other: "XLM" }] as [string, { Other: string }] }, max_age: 0 };

  it("every reason has its words", () => {
    const wrong = {
      ...ok,
      records: 0,
      min_history: 0,
      max_dev_bps: 0,
      max_age: 0,
      refs: [feed, feed, feed, feed, feed],
      ref_max_dev_bps: 0,
      level: 3,
      min_hold_ledgers: 0,
      normal_rounds: 0,
      band_bps: 0,
    };
    expect(policyProblems(wrong)).toEqual([
      "records must be 1 to 19",
      "min_history must be 1 to records",
      "max_dev_bps must be above 0",
      "max_age must be above 0",
      "at most 4 second prices",
      "every second price needs a max_age above 0",
      "the feed cannot be its own second price",
      "each second price must be a different source",
      "ref_max_dev_bps must be above 0",
      "with a second price, ref_max_dev_bps must be at most -1 at a band of 0",
      "level must be 2 or 4",
      "min_hold_ledgers must be above 0",
      "normal_rounds must be 1 to 20",
      "band_bps must be 1 to max_dev_bps",
    ]);
    expect(policyProblems({ ...ok, require_ref: true })).toEqual(["require_ref needs a second price"]);
  });

  it("numbers must fit the contract's 32 bits", () => {
    expect(policyProblems({ ...ok, min_hold_ledgers: 2 ** 32 - 1 })).toEqual([]);
    expect(policyProblems({ ...ok, min_hold_ledgers: 2 ** 32 })).toEqual(["min_hold_ledgers must be above 0"]);
  });

  it("two feeds whose names run into each other are still two", () => {
    expect(policyProblems({ ...ok, refs: [second("A", "12"), second("A1", "2")] })).toEqual([]);
  });
});

it("the two votes say what they do", () => {
  const steps = handOverSteps({
    governorWasm: wasm("vendor/soroban-governor/governor.wasm"),
    poolWasm: wasm("vendor/blend-v2/pool.wasm"),
    guardianWasm: wasm("deployments/wasm/firebreak_guardian.wasm"),
    pool: POOL,
    guardian: GUARDIAN,
  });
  expect(steps.map(({ title, description, calls }) => [title, description, calls])).toEqual([
    [
      "Propose the Firebreak guardian as pool admin",
      "Step 1 of 2. Changes nothing until the guardian accepts.",
      `${POOL}.propose_admin(${GUARDIAN})`,
    ],
    [
      "Accept the pool into the Firebreak guardian",
      "Step 2 of 2. The guardian becomes the pool admin. The DAO keeps every admin function through it, and return_admin is the way out.",
      `${GUARDIAN}.accept_pool_admin(${POOL})`,
    ],
  ]);
});
