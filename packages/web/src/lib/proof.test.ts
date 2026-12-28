import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { type Recording, replayTransport } from "../../../census/src/transport";
import { claims, type Finding, liveCtx, type Recorded, SIMULATED } from "./proof";

// One real run of every check, 24 Dec 2026, and of the lock's own on 28 Dec, with the records they were about.
const { data, rec } = JSON.parse(readFileSync(new URL("../../test/proof-recorded.json", import.meta.url), "utf8")) as {
  data: Recorded;
  rec: Recording;
};
const copy = <T>(x: T): T => structuredClone(x);
async function run(id: string, r: Recording = rec, d: Recorded = data): Promise<Finding | string> {
  const t = replayTransport(r);
  return claims(d)
    .find((c) => c.id === id)!
    .check(liveCtx(t, t))
    .catch((e: Error) => e.message);
}
const passes = async (...a: Parameters<typeof run>) => {
  const r = await run(...a);
  return typeof r === "string" ? "unknown" : r.pass;
};
const txKey = (hash: string) => Object.keys(rec).find((k) => k.endsWith(`/transactions/${hash}`))!;
const step = (re: RegExp) => data.deployment!.status_admin!.steps.find((s) => re.test(s.step))!.tx.hash;

test("every claim passes on what the networks answered", async () => {
  const all = claims(data);
  expect(all.map((c) => c.id)).toEqual([
    "new-code",
    "new-refused",
    "new-loss",
    "lock-code",
    "lock-closed",
    "lock-refused",
    "lock-loss",
    "size",
    "route",
    "byhand",
    "oracle",
    "february",
    "code",
    "same",
    "calm",
    "outsider",
    "loan",
    "exit",
    "signatures",
    "back",
  ]);
  for (const c of all) expect([c.id, await run(c.id)]).toMatchObject([c.id, { pass: true }]);
}, 20_000);

test("a claim fails when the transaction ended the other way", async () => {
  for (const [id, re] of [
    ["outsider", /^Trigger in Active/],
    ["loan", /^Borrow of 50,000/],
    ["exit", /^Supplier withdraws/],
    ["exit", /^Borrower repays/],
    ["signatures", /^Hand-over with three/],
    ["signatures", /^Multisig offers the status-admin/],
    ["back", /^Multisig accepts it$/],
  ] as const) {
    const r = copy(rec) as Record<string, any>,
      tx = r[txKey(step(re))].body;
    tx.successful = !tx.successful;
    expect([id, await passes(id, r)]).toEqual([id, false]);
  }
});

/** The recorded loans of the lock: paid without it, refused with it, and the known loss. */
const loan = (re: RegExp) =>
  (data.lock!.story!.steps as { step: string; loan?: number; tx: { hash: string } }[]).find(
    (s) => re.test(s.step) && s.tx.hash in data.results!,
  )!.tx.hash;
const paid = loan(/^February loan 3 of 3, 61,249.28 sXLM$/),
  refused = loan(/through the door$/),
  loss = loan(/^A LOSS/);
/** Changes what the test network answers to one view call. */
async function whenAsked(id: string, change: (fn: string, contract: string, value: any) => unknown): Promise<Finding> {
  const t = replayTransport(rec),
    c = liveCtx(t, t),
    call = c.testnet.call.bind(c.testnet);
  c.testnet.call = async (contract, fn, ...args) => {
    const r = await call(contract, fn, ...args);
    return r.ok ? { ...r, value: change(fn, contract, r.value) } : r;
  };
  return claims(data)
    .find((x) => x.id === id)!
    .check(c);
}

test("the lock's code: another hash, another owner or another pool fails", async () => {
  const hash = copy(data);
  hash.lock!.contracts.door.wasm_sha256 = "00".repeat(32);
  expect(await passes("lock-code", rec, hash)).toBe(false);
  for (const change of [
    (d: Recorded) => {
      d.lock!.accounts.dao = data.lock!.contracts.door.id;
    },
    (d: Recorded) => {
      d.lock!.contracts.door_pool.id = d.lock!.contracts.open_pool.id;
    },
    (d: Recorded) => {
      d.lock!.contracts.door.tx = data.deployment!.contracts.guardian.tx;
    },
  ]) {
    const d = copy(data);
    change(d);
    expect(await passes("lock-code", rec, d)).toBe(false);
  }
});

test("the lock in charge: another admin or a lower minimum fails", async () => {
  expect((await whenAsked("lock-closed", (_, __, v) => v)).pass).toBe(true);
  expect(
    await whenAsked("lock-closed", (fn, _, v) => (fn === "get_admin" ? data.lock!.accounts.dao : v)),
  ).toMatchObject({ pass: false, detail: expect.stringContaining("Admin: GAP7N") });
  expect(
    await whenAsked("lock-closed", (fn, _, v) =>
      fn === "get_config" ? { ...v, min_collateral: v.min_collateral - 1n } : v,
    ),
  ).toMatchObject({ pass: false, detail: expect.stringContaining("The pool lends past it") });
});

test("paid without the lock and refused with it: fails if one ended the other way, was another request, or the pools read different prices", async () => {
  for (const id of [paid, refused]) {
    const r = copy(rec) as Record<string, any>;
    r[txKey(id)].body.successful = false;
    expect(await passes("lock-refused", r)).toBe(false);
  }
  const amount = copy(data);
  amount.lock!.loans[2].amount = "1";
  expect(await passes("lock-refused", rec, amount)).toBe(false);
  // Another answer than the network's hash stands for doesn't count, not even one that suits us.
  const suits = copy(data);
  suits.results![refused] = data.results![loss];
  expect(await run("lock-refused", rec, suits)).toMatchObject({
    pass: false,
    detail: expect.stringContaining("not our copy"),
  });
  // The false price came after the first loan.
  const late = copy(rec) as Record<string, any>,
    jump = data.lock!.story!.steps.find((s) => /^One bad price/.test(s.step))!.tx.hash;
  late[txKey(jump)].body.ledger = 6_476_125;
  expect(await passes("lock-refused", late)).toBe(false);
  expect(
    await whenAsked("lock-refused", (_, contract, v) =>
      contract === data.lock!.contracts.open_pool.id ? { ...v, oracle: contract } : v,
    ),
  ).toMatchObject({ pass: false, detail: expect.stringContaining("different price sources") });
});

test("the known loss: fails if the loan did not go through, or its result is not the network's", async () => {
  const r = copy(rec) as Record<string, any>;
  r[txKey(loss)].body.successful = false;
  expect(await passes("lock-loss", r)).toBe(false);
  const edited = copy(data);
  edited.results![loss].events = [];
  expect(await passes("lock-loss", rec, edited)).toBe(false);
  const missing = copy(data);
  delete missing.results![loss];
  expect(await run("lock-loss", rec, missing)).toContain("no copy of this result");
});

const newStep = (re: RegExp, pool: string) =>
  data.worst!.story!.steps.find((s) => re.test(s.step) && s.pool === pool)!.tx.hash;
const newRefused = newStep(/^THE ATTACK/, "new"),
  firstPaid = newStep(/^THE ATTACK/, "present"),
  newLoss = newStep(/^A LOSS/, "new"),
  lie = newStep(/^Feed B says/, "both");

test("the code of the current lock: another hash, another owner or another pool fails", async () => {
  expect(data.worst!.contracts.new_lock.wasm_sha256).toMatch(/^3e0ff529/);
  for (const change of [
    (d: Recorded) => {
      d.worst!.contracts.new_lock.wasm_sha256 = d.worst!.contracts.present_lock.wasm_sha256;
    },
    (d: Recorded) => {
      d.worst!.accounts.dao = d.worst!.contracts.new_lock.id;
    },
    (d: Recorded) => {
      d.worst!.contracts.new_pool.id = d.worst!.contracts.present_pool.id;
    },
  ]) {
    const d = copy(data);
    change(d);
    expect(await passes("new-code", rec, d)).toBe(false);
  }
});

test("the sudden lie: fails if the current lock paid, the earlier one didn't, it failed for another reason, was another request, or a source turned false later", async () => {
  for (const id of [newRefused, firstPaid]) {
    const r = copy(rec) as Record<string, any>;
    r[txKey(id)].body.successful = !r[txKey(id)].body.successful;
    expect(await passes("new-refused", r)).toBe(false);
  }
  const late = copy(rec) as Record<string, any>;
  late[txKey(lie)].body.ledger = 6_486_900;
  expect(await passes("new-refused", late)).toBe(false);
  const amount = copy(data);
  amount.worst!.loans[0].amount = "1";
  expect(await run("new-refused", rec, amount)).toMatchObject({
    pass: false,
    detail: expect.stringContaining("not the one we wrote down"),
  });
  // The error number is gone after about a week. Another number would be another reason.
  const why = Object.keys(rec).find((k) => k.includes(" getTransaction ") && k.includes(newRefused))!,
    old = copy(rec);
  expect(await run("new-refused")).toMatchObject({
    pass: true,
    detail: expect.stringContaining("Error 8, not covered"),
  });
  delete old[why];
  expect(await run("new-refused", old)).toMatchObject({
    pass: true,
    detail: expect.stringContaining("no longer on the network"),
  });
  const reason = copy(rec);
  reason[why] = rec[Object.keys(rec).find((k) => k.includes(" getTransaction ") && !k.includes(newRefused))!];
  expect(await passes("new-refused", reason)).toBe(false);
});

test("the known loss of the current lock: fails if the loan did not go through, or its result is not the network's", async () => {
  const r = copy(rec) as Record<string, any>;
  r[txKey(newLoss)].body.successful = false;
  expect(await passes("new-loss", r)).toBe(false);
  const edited = copy(data);
  edited.results![newLoss].events = [];
  expect(await passes("new-loss", rec, edited)).toBe(false);
});

test("signatures are really checked", async () => {
  const r = copy(rec) as Record<string, any>,
    tx = r[txKey(step(/^Multisig offers the status-admin/))].body;
  tx.signatures[0] = btoa(String.fromCharCode(...new Uint8Array(64)));
  expect(await run("signatures", r)).toMatchObject({
    pass: false,
    detail: expect.stringContaining("3 valid signatures: accepted"),
  });
});

test("numbers and hashes are compared, not repeated", async () => {
  const d = copy(data);
  d.census!.pools[0].money!.supplied_usd *= 2;
  expect(await passes("size", rec, d)).toBe(false);
  const e = copy(data);
  e.deployment!.status_admin!.contracts.guardian.wasm_sha256 = "00".repeat(32);
  expect(await passes("code", rec, e)).toBe(false);
  const f = copy(data);
  f.replay!.without_firebreak[2].detail.amount! += 1;
  expect(await passes("february", rec, f)).toBe(false);
  const g = copy(data);
  g.deployment!.status_admin!.multisig.account = "GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4";
  expect(await passes("back", rec, g)).toBe(false);
});

test("a contract that was not created directly from the published code fails", async () => {
  const k = data.deployment!.status_admin!.contracts;
  // The engine's record names the guardian's creation, so it made another contract.
  const other = copy(data);
  other.deployment!.status_admin!.contracts.policy_engine.tx = k.guardian.tx;
  expect(await run("code", rec, other)).toMatchObject({
    pass: false,
    detail: expect.stringContaining("not created directly"),
  });
  // Right contract and code, but made for another owner.
  const owner = copy(data);
  owner.deployment!.accounts.dao = k.guardian.id;
  expect(await passes("code", rec, owner)).toBe(false);
  // A call to a contract is not a direct creation.
  const called = copy(data);
  called.deployment!.contracts.guardian.tx = step(/^Trigger in Active/);
  expect(await run("code", rec, called)).toContain("did not create a contract directly");
  const unnamed = copy(data);
  unnamed.deployment!.contracts.guardian.tx = null;
  expect(await passes("code", rec, unnamed)).toBe("unknown");
});

test("what can't be looked up is unknown, never passed", async () => {
  for (const c of claims(data)) expect([c.id, await passes(c.id, {})]).toEqual([c.id, "unknown"]);
  const gone = copy(rec) as Record<string, any>;
  gone[txKey(step(/^Borrow of 50,000/))] = { status: 404, body: null };
  expect(await run("loan", gone)).toContain("no longer has this transaction");
  const swapped = copy(rec) as Record<string, any>;
  swapped[txKey(step(/^Borrow of 50,000/))] = rec[txKey(step(/^Trigger in Active/))];
  expect(await run("loan", swapped)).toContain("another transaction");
  // After about a week only the error number is gone. The refusal itself can still be checked.
  const old = Object.fromEntries(Object.entries(rec).filter(([k]) => !k.includes(" getTransaction ")));
  expect(await run("loan", old)).toMatchObject({
    pass: true,
    detail: expect.stringContaining("no longer on the network"),
  });
});

test("a claim without its transactions in the record is left out", () => {
  const d = copy(data);
  d.deployment!.status_admin!.steps = d.deployment!.status_admin!.steps.filter(
    (s) => !/^Hand-over with three/.test(s.step),
  );
  expect(claims(d).map((c) => c.id)).not.toContain("signatures");
  expect(claims({ deployment: null, census: null, replay: null }).map((c) => c.id)).toEqual(["byhand", "oracle"]);
});

const big = new URL("../../../../eval/big-tests/results/contract.jsonl", import.meta.url);
test.skipIf(!existsSync(big))(
  "the number of simulated loan requests is what the big tests wrote down, and no answer was wrong",
  () => {
    const lines = readFileSync(big, "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as { tried: number; wrong: number; broke_off: number }),
      sum = (k: keyof (typeof lines)[number]) => lines.reduce((n, l) => n + l[k], 0);
    expect([sum("tried"), sum("wrong"), sum("broke_off")]).toEqual([SIMULATED.requests, 0, 0]);
  },
);

test("when Horizon can't give the owners' account, the ledger entry of the RPC server says the same", async () => {
  const r = copy(rec);
  delete r[Object.keys(r).find((k) => k.includes("horizon-testnet") && k.includes("/accounts/"))!];
  expect([await passes("outsider", r), await passes("signatures", r)]).toEqual([true, true]);
  const three = copy(r) as Record<string, any>,
    refused = three[txKey(step(/^Hand-over with three/))].body;
  refused.successful = true;
  expect(await passes("signatures", three)).toBe(false);
});
