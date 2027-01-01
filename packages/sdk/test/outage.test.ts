// try-door.sh may show its saved run only when the test network really failed. A refusal, a wrong result or a fault of ours must stay visible.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { BLEND_REFUSES, type Loan, type Try } from "../../../scripts/door-lib.ts";
import { savedRun, watchNetwork, wrongAnswers } from "../../../scripts/outage.ts";

const real = globalThis.fetch,
  quick = { patience: 60, pause: 5, limit: 20 },
  RPC_URL = "https://soroban-testnet.stellar.org";
beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  globalThis.fetch = real;
  vi.restoreAllMocks();
});
const answers = (...list: (() => Promise<Response>)[]) => {
  let i = 0;
  globalThis.fetch = () => list[Math.min(i++, list.length - 1)]();
  return () => i;
};
const json =
  (body: unknown, status = 200) =>
  async () =>
    new Response(JSON.stringify(body), { status });
const refused = async () => {
  throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
};
const silent = () =>
  new Promise<Response>((_, no) => {
    setTimeout(() => no(Object.assign(new Error("timeout"), { name: "TimeoutError" })), 20);
  });
const ask = (body = "{}") => fetch(RPC_URL, { method: "POST", body });

test.each([
  ["refuses the connection", refused, /doesn't answer \(ECONNREFUSED\)/],
  ["never answers", silent, /doesn't answer, for/],
  ["has error 503", json({}, 503), /error 503/],
  ["limits us", json({}, 429), /error 429/],
  ["is too busy", json({ error: { code: -32004, message: "preflight queue full; retry later" } }), /too busy/],
])(
  "the network counts as down when it %s until the patience is over, and then nothing waits any more",
  async (_, trouble, why) => {
    const asked = answers(trouble),
      net = watchNetwork(quick);
    await expect(ask()).rejects.toThrow("given up");
    expect(net.down).toMatch(why);
    const before = asked();
    expect(before).toBeGreaterThan(1);
    await expect(ask()).rejects.toThrow("given up");
    expect(asked()).toBe(before);
  },
);

test("a short failure is waited out, and the answer comes through unchanged", async () => {
  answers(refused, json({}, 502), json({ result: { sequence: 7 } }));
  const net = watchNetwork({ ...quick, patience: 5_000 });
  expect(await (await ask()).json()).toEqual({ result: { sequence: 7 } });
  expect(net.down).toBeNull();
});

test.each([
  ["an error of the contract", json({ result: { error: "HostError: Error(Contract, #1224)" } })],
  ["a wrong request", json({ error: { code: -32602, message: "invalid parameters" } })],
  ["an account that does not exist", json({}, 404)],
  ["a bad request", json({}, 400)],
])("%s is an answer, not a failure of the network", async (_, answer) => {
  const asked = answers(answer),
    net = watchNetwork(quick);
  await ask();
  expect([asked(), net.down]).toEqual([1, null]);
});

test("a request that we built wrongly is our fault", async () => {
  answers(async () => {
    throw new TypeError("Request with GET/HEAD method cannot have body.");
  });
  const net = watchNetwork(quick);
  await expect(ask()).rejects.toThrow("cannot have body");
  await expect(fetch("not an address")).rejects.toThrow("Invalid URL");
  expect(net.down).toBeNull();
});

test("a network that answers but closes no ledger counts as down, one that goes on does not", async () => {
  const latest = '{"method":"getLatestLedger"}';
  let ledger = 5;
  globalThis.fetch = () => json({ result: { sequence: ledger } })();
  const net = watchNetwork({ ...quick, patience: 40 });
  for (let i = 0; i < 6; i++) {
    await ask(latest);
    ledger++;
    await new Promise((r) => setTimeout(r, 20));
  }
  expect(net.down).toBeNull();
  await expect(
    (async () => {
      for (;;) {
        await ask(latest);
        await new Promise((r) => setTimeout(r, 10));
      }
    })(),
  ).rejects.toThrow("given up");
  expect(net.down).toMatch(/closed no ledger/);
});

const attempt = (more: Partial<Try>): Try => ({
  pool: "door",
  via: "door",
  way: "one_loan",
  wallet: "G",
  tx: "aa",
  early: [],
  ledger: 1,
  order: 1,
  answer: "Refused: Abnormal",
  paid: false,
  usd: 0,
  ...more,
});
const loan = (more: Partial<Loan>): Loan => ({
  when: "before",
  wallet: "G",
  tx: "aa",
  answer: "Done",
  worked: true,
  ...more,
});
test("what may stand before a saved run: attacks that were refused or not answered, payouts of the open pool, and loans that worked", () => {
  expect(
    wrongAnswers({
      loans: [
        loan({}),
        loan({ answer: "the test network was given up", worked: false }),
        loan({ answer: "", worked: false }),
      ],
      tries: [
        attempt({}),
        attempt({ via: "pool", answer: BLEND_REFUSES }),
        attempt({ tx: null, answer: "not sent" }),
        attempt({ tx: null, answer: "the test network was given up" }),
        attempt({ pool: "open", via: "pool", answer: "Done" }),
        attempt({ pool: "open", via: "pool", answer: "Done", paid: true, usd: 1_000 }),
      ],
    }),
  ).toEqual([]);
});
test.each([
  ["the pool with the door paid", { tries: [attempt({ paid: true, usd: 1_000 })], loans: [] }],
  [
    "the door let an attack through, and the payout was not read any more",
    { tries: [attempt({ answer: "Done" })], loans: [] },
  ],
  ["the door refused for another reason", { tries: [attempt({ answer: "Refused: EngineFailed" })], loans: [] }],
  ["an attack was built wrongly", { tries: [attempt({ tx: null, answer: "send aa: ERROR txMalformed" })], loans: [] }],
  ["the open pool refused", { tries: [attempt({ pool: "open", via: "pool", answer: "contract #1205" })], loans: [] }],
  ["a normal loan was refused", { tries: [], loans: [loan({ answer: "Refused: Abnormal", worked: false })] }],
])("what never hides behind a saved run: %s", (_, round) => {
  expect(wrongAnswers(round)).toHaveLength(1);
});

test("every line of the saved run says that it is not happening now, and it holds the links and no key", () => {
  const lines = savedRun("another lock");
  expect(lines.every((l) => /^saved run of 2026-\d\d-\d\d \d\d:\d\d UTC, not happening now \| /.test(l))).toBe(true);
  expect(lines[0]).toContain("an earlier copy of the lock");
  const text = lines.join("\n");
  expect(new Set(text.match(/testnet\/tx\/[0-9a-f]{64}/g)).size).toBeGreaterThanOrEqual(18);
  expect(text).toContain("with the door:    0 of 9 attacks were paid");
  expect(text).not.toMatch(/\bS[A-Z2-7]{55}\b/);
});

/** The real script with a network made here. Its clock runs 100 times faster, so a minute of patience is over in half a second. */
const script = (network: string) =>
  spawnSync(
    process.execPath,
    [
      "--import",
      `data:text/javascript,${encodeURIComponent(`
  const wait = setTimeout, now = Date.now, start = now(), json = (b, status = 200) => new Response(JSON.stringify(b), { status }), dead = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); };
  globalThis.setTimeout = (f, ms, ...a) => wait(f, ms / 100, ...a);
  Date.now = () => start + (now() - start) * 100;
  const hello = { result: { passphrase: 'Test SDF Network ; September 2015', friendbotUrl: 'https://friendbot.stellar.org/' } };
  let asked = 0;
  globalThis.fetch = async (url, init) => (${network})(String(init?.body ?? url), ++asked);`)}`,
      fileURLToPath(new URL("../../../scripts/door.ts", import.meta.url)),
      "try",
    ],
    { encoding: "utf8", timeout: 60_000 },
  );
const marked = (out: string) => out.split("\n").filter((l) => l.startsWith("saved run of ")).length,
  all = () =>
    JSON.parse(readFileSync(new URL("../../../deployments/try-door-saved.json", import.meta.url), "utf8"))
      .lines.join("\n")
      .split("\n").length;

test.each([
  ["the network is down from the start", "dead"],
  ["the network fails after the first answers", "(q) => (/getNetwork/.test(q) ? json(hello) : dead())"],
])(
  "try-door.sh, when %s: one sentence, the whole saved run, and code 75",
  (_, network) => {
    const { status, stdout, stderr } = script(network);
    expect([status, stderr]).toEqual([75, ""]);
    expect(stdout).toMatch(
      /failed before the attack could start: .* doesn't answer \(ENOTFOUND\), for \d+ seconds now\./,
    );
    expect(marked(stdout)).toBe(all());
    expect(stdout.split("\n").filter((l) => /PAID|refused/.test(l) && !l.startsWith("saved run of "))).toEqual([]);
  },
  70_000,
);

test.each([
  ["a fault of ours", "(q) => (/getNetwork/.test(q) ? json(hello) : json({}, 400))"],
  [
    "a fault of ours, and then the network fails too",
    "(q, n) => (n === 1 ? json(hello) : n === 2 ? json({}, 400) : dead())",
  ],
  ["another network", "() => json({ result: { passphrase: 'Public Global Stellar Network ; September 2015' } })"],
])(
  "try-door.sh, after %s: code 1 and no saved run",
  (_, network) => {
    const { status, stdout } = script(network);
    expect([status, marked(stdout)]).toEqual([1, 0]);
  },
  70_000,
);
