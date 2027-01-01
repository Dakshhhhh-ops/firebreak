// The SDK's own calls: governor calldata, envelope hashes, error names, the evidence hash, and how Chain retries and refuses mainnet.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { Keypair, Operation, TransactionBuilder, contract, scValToNative, xdr } from "@stellar/stellar-sdk";
import { Account } from "@stellar/stellar-sdk";
import { Chain, PASSPHRASE, busy, envelopeMatches, evidenceHash, onChainError } from "../src/chain.ts";
import { GUARDIAN_ERROR, Mode, Outcome, POLICY_ERROR, policyErrorName } from "../src/firebreak.ts";
import { handOverSteps } from "../src/proposal.ts";
import { loadEvidence } from "../../../scripts/evidence.ts";

const root = join(import.meta.dirname, "..", "..", "..");
const wasm = (p: string) => readFileSync(join(root, p));
const POOL = "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS";
const GUARDIAN = "CANSYFVMIP7JVYEZQ463Y2I2VLEVNLDJJ4QNZTDBGLOOGKURPTW4A6FQ";
const opts = {
  governorWasm: wasm("vendor/soroban-governor/governor.wasm"),
  poolWasm: wasm("vendor/blend-v2/pool.wasm"),
  guardianWasm: wasm("deployments/wasm/firebreak_guardian.wasm"),
  pool: POOL,
  guardian: GUARDIAN,
};

it("hand-over calldata decodes to the two calls, in the governor's own shape", () => {
  const [propose, accept] = handOverSteps(opts).map((s) => scValToNative(xdr.ScVal.fromXDR(s.action_xdr, "base64")));
  expect(propose).toEqual(["Calldata", { contract_id: POOL, function: "propose_admin", args: [GUARDIAN], auths: [] }]);
  expect(accept).toEqual([
    "Calldata",
    { contract_id: GUARDIAN, function: "accept_pool_admin", args: [POOL], auths: [] },
  ]);
  // and the governor's spec accepts them as `propose` arguments
  const spec = contract.Spec.fromWasm(opts.governorWasm);
  expect(spec.funcs().some((f) => f.name.toString() === "propose")).toBe(true);
  expect(() => handOverSteps({ ...opts, guardian: Keypair.random().publicKey() })).toThrow(/contract IDs/);
});

it("an envelope matches only its own hash", () => {
  const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), "1"), {
    fee: "100",
    networkPassphrase: PASSPHRASE,
  })
    .addOperation(Operation.bumpSequence({ bumpTo: "5" }))
    .setTimeout(0)
    .build();
  const hash = Buffer.from(tx.hash()).toString("hex");
  expect(envelopeMatches(tx.toXDR(), hash)).toBe(true);
  expect(
    envelopeMatches(
      tx.toXDR(),
      hash.replace(/^./, (c) => (c === "0" ? "1" : "0")),
    ),
  ).toBe(false);
});

it("reports the error a recorded transaction failed with", () => {
  // On purpose the real testnet records, not a fixture: onChainError must read what the network really returned.
  const { scenario } = JSON.parse(readFileSync(join(root, "deployments", "testnet.json"), "utf8"));
  const evidence = loadEvidence(join(root, "deployments", "evidence"));
  const codes = scenario.steps
    .filter((s: { tx: { ok: boolean } }) => !s.tx.ok)
    .map((s: { tx: { hash: string } }) => onChainError(evidence.get(s.tx.hash)!.diagnosticEventsXdr));
  expect(codes).toEqual(["contract #3", "contract #1206", expect.stringMatching(/^auth /)]);
});

it("uses the names and codes of the contract source", () => {
  const src = readFileSync(join(root, "contracts", "firebreak-policy", "src", "types.rs"), "utf8");
  const guardian = readFileSync(join(root, "contracts", "firebreak-guardian", "src", "lib.rs"), "utf8");
  const cases = (name: string, src_ = src) =>
    Object.fromEntries(
      [...src_.match(new RegExp(`pub enum ${name} \\{([^}]*)\\}`))![1].matchAll(/^ +(\w+) = (\d+),/gm)].map((m) => [
        m[1],
        Number(m[2]),
      ]),
    );
  expect(cases("Error")).toEqual(POLICY_ERROR);
  expect(GUARDIAN_ERROR).toMatchObject(cases("Error", guardian)); // it also knows the errors of newer guardians
  expect(cases("Mode")).toEqual(Mode);
  expect(cases("Outcome")).toEqual(Outcome);
  expect(policyErrorName(13)).toBe("DaoOnly (13)");
});

it("hashes evidence like the contract", () => {
  // the worked example in docs/handoff/contracts.md, which a contract test produces too
  const [ONE, now] = [10n ** 14n, 1_771_707_300n];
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
  const rounds = [
    [100n * ONE, 20n],
    [ONE, 320n],
    [(ONE * 101n) / 100n, 620n],
    [(ONE * 99n) / 100n, 920n],
  ].map(([price, ago]) => ({ price, timestamp: now - ago }));
  expect(
    evidenceHash({
      opened_ts: now,
      resolution: 300n,
      policy,
      rounds,
      refs: [{ position: 1, price: ONE, timestamp: now, max_age: 3600n }],
    }),
  ).toBe("38f61197a90b0113649b9a263b2614851cc9ce5dbb43b957cf6560b2ff45bc00");
});

it("retries a busy RPC node, but not a real error", async () => {
  let calls = 0;
  const flaky = async () => {
    if (++calls < 2) throw { code: -32004, message: "preflight queue full; retry later" };
    return "ok";
  };
  expect(await busy(flaky)).toBe("ok");
  await expect(
    busy(async () => {
      throw new Error("HostError: Error(Contract, #3)");
    }),
  ).rejects.toThrow(/#3/);
}, 10_000);

it("sends again when a connection drops, and finds a transaction whose reply was lost", async () => {
  const chain = new Chain("https://example.invalid");
  let sends = 0;
  chain.server.sendTransaction = async () => {
    if (++sends === 1) throw new TypeError("fetch failed");
    return { status: "ERROR", errorResult: { result: "tx_bad_seq" } } as never;
  };
  chain.server._getTransaction = async () => ({ status: "SUCCESS", ledger: 7 }) as never;
  chain.server.getTransaction = async () => ({ status: "SUCCESS" }) as never;
  const source = Keypair.random().publicKey();
  const op = Operation.bumpSequence({ bumpTo: "5" });
  const tx = new TransactionBuilder(new Account(source, "1"), { fee: "100", networkPassphrase: PASSPHRASE })
    .addOperation(op)
    .setTimeout(0)
    .build();
  expect(await chain.submit(tx)).toMatchObject({ ok: true, ledger: 7 });
  expect(sends).toBe(2);
  // a node that is behind still reports sequence 1, but 2 is used
  chain.server.getAccount = async () => new Account(source, "1") as never;
  expect((await chain.build(source, op)).sequence).toBe("3");
}, 10_000);

it("sends again a ledger later when the node had no room yet, not only after 20 seconds", async () => {
  const chain = new Chain("https://example.invalid");
  let sends = 0;
  chain.server.sendTransaction = async () => ({ status: ++sends === 1 ? "TRY_AGAIN_LATER" : "PENDING" }) as never;
  chain.server._getTransaction = async () =>
    (sends === 1 ? { status: "NOT_FOUND" } : { status: "SUCCESS", ledger: 7 }) as never;
  chain.server.getTransaction = async () => ({ status: "SUCCESS" }) as never;
  const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), "1"), {
    fee: "100",
    networkPassphrase: PASSPHRASE,
  })
    .addOperation(Operation.bumpSequence({ bumpTo: "5" }))
    .setTimeout(0)
    .build();
  expect(await chain.submit(tx)).toMatchObject({ ok: true, ledger: 7 });
  expect(sends).toBe(2);
}, 10_000);

it("bids high only on testnet", async () => {
  const fee = async (passphrase: string) =>
    (
      await new Chain("https://example.invalid", passphrase).build(
        Keypair.random().publicKey(),
        Operation.bumpSequence({ bumpTo: "5" }),
        "0",
      )
    ).fee;
  expect(await fee(PASSPHRASE)).toBe("1000000");
  expect(await fee("Public Global Stellar Network ; September 2015")).toBe("100");
});

it("refuses to write to anything but testnet", async () => {
  const chain = new Chain("https://example.invalid", "Public Global Stellar Network ; September 2015");
  chain.server.getNetwork = async () => ({
    passphrase: "Public Global Stellar Network ; September 2015",
    protocolVersion: "30",
  });
  await expect(chain.assertTestnet()).rejects.toThrow(/refusing/);
});
