import { type Keypair, scValToNative } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Call, Landed, Signed } from "./ownnet";

// A small stand-in for the test network. Every transaction takes five seconds, like a ledger. It keeps the rules that matter for the order: what has to be there first, and one transaction at a time for each key.
const net = vi.hoisted(() => {
  const start = () => ({
    sent: [] as string[],
    did: new Set<string>(),
    landed: new Map<string, unknown>(),
    busy: new Set<string>(),
    payers: new Set<string>(),
    exists: new Set<string>(),
    faucet: 0,
    n: 0,
    /** `lose`: this call never lands, once. `off`: nothing answers. `poor`: the faucet doesn't answer. `broke`: the lender has no dollars left. */
    lose: "",
    off: false,
    poor: false,
    broke: false,
    most: 0,
    a: 1.057,
    b: 1.057,
    always: false,
    installed: false,
    out: false,
    status: 6,
    cash: 0,
    supplied: 0,
    owed: 0,
    used: 0,
    cap: 0,
  });
  /** The page's own class, new after each reload. */
  const Refused = null as unknown as typeof import("./errors").Refused;
  return { Refused, start, s: start(), POOL: "CCZ54UAM6RWFZ7U42KQVP5HYJNJSAZDH2ANHWVLF5G45BNK7JUFFUR4K" };
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FIRST: Record<string, string[]> = {
  set_reserve: ["queue_set_reserve"],
  install: ["propose_admin", "lock"],
  set_rule: ["set_policy", "lock"],
  stage: ["allow_staging"],
  deposit: ["deploy", "join_pool"],
  set_status: ["install"],
  update_status: ["set_status", "deposit", "set_rule"],
};

vi.mock("./chain", async (actual) => ({
  ...(await actual<typeof import("./chain")>()),
  exists: async (a: string) => {
    if (net.s.off) throw new TypeError("Failed to fetch");
    return net.s.exists.has(a);
  },
  fund: async (a: string) => {
    await sleep(5000);
    if (net.s.poor)
      throw new Error(
        "Stellar's faucet, which gives out the test money, doesn't answer right now. That has nothing to do with our lock. Try again in a minute.",
      );
    net.s.faucet++;
    net.s.exists.add(a);
    return "f".repeat(64);
  },
  movedTo: (_: string, __: string, events: bigint[]) => events.reduce((a, b) => a + b, 0n),
  simulate: async (on: string, fn: string) => {
    if (net.s.off) throw new TypeError("Failed to fetch");
    const s = net.s,
      w = (n: number) => BigInt(Math.round(n * 1e7)),
      one = 10n ** 12n;
    const say = (p: number) => ({ price: BigInt(Math.round(p * 1e6)) * 10n ** 8n, timestamp: 1n });
    return {
      ledger: 1,
      value: {
        pool: net.POOL,
        engine: net.POOL,
        get_config: { oracle: places?.feedA, min_collateral: s.installed ? 2n ** 127n - 1n : 5n, status: s.status },
        get_admin: s.installed ? (s as Net).lock : "GOWNER",
        rule: { cap: w(s.cap) },
        used: w(s.used),
        balance: w(s.cash),
        get_reserve: { data: { b_rate: one, b_supply: w(s.supplied), d_rate: one, d_supply: w(s.owed) } },
        policy: { refs: [{ source: ["Sep40", places?.feedB] }], ref_max_dev_bps: 690 },
        lastprice: say(on === places?.feedA ? s.a : s.b),
        installed: s.installed,
      }[fn],
    };
  },
  blendRequests: (_: string, r: { amount: bigint; request_type: number }[]) => r,
}));
type Net = ReturnType<typeof net.start> & { lock?: string };

vi.mock("./ownnet", async (actual) => {
  const real = await actual<typeof import("./ownnet")>();
  const later = async (
    name: string,
    payer: string,
    note: (s: Signed) => void,
    apply: () => Partial<Landed>,
  ): Promise<Landed> => {
    const s = net.s as Net;
    if (s.off) throw new TypeError("Failed to fetch");
    if (s.busy.has(payer)) throw new Error(`${payer} sent two at once`);
    s.busy.add(payer);
    s.payers.add(payer);
    s.most = Math.max(s.most, s.busy.size);
    const hash = String(++s.n).padStart(64, "0");
    note({ hash, until: Math.floor(Date.now() / 1000) + 60 });
    try {
      await sleep(5000);
      if (s.lose === name) {
        s.lose = "";
        await sleep(60_000);
        throw new real.Expired("The network was too busy to take the transaction.");
      }
      const r = { hash, ok: true, code: null, events: [], ledger: 1, ...apply() } as Landed;
      s.landed.set(hash, r);
      s.sent.push(name);
      s.did.add(name.split(" ")[0]);
      return r;
    } finally {
      s.busy.delete(payer);
    }
  };
  const pays = (n: number) => ({
    value: ["Done"],
    events: [BigInt(Math.round(n * 1e7))] as unknown as Landed["events"],
  });
  return {
    ...real,
    codeOf: async () => "code",
    wouldReturn: async () => net.POOL,
    likeTiny: async () => ({ like: true }),
    find: async ({ hash }: Signed) => net.s.landed.get(hash) ?? null,
    classic: (signers: Keypair[], ops: {}[], note: (s: Signed) => void) =>
      later(`accounts ${ops.length}`, signers[0].publicKey(), note, () => {
        for (const k of signers) net.s.exists.add(k.publicKey());
        return {};
      }),
    call: (as: Keypair, from: Keypair, c: Call, note: (s: Signed) => void, given?: unknown) => {
      const s = net.s as Net,
        made =
          c.salt &&
          ["engine", "lock", "feedA", "feedB"].find((n) => c.salt!.startsWith(Buffer.from(n).toString("hex"))),
        name = made || c.fn;
      if (made === "lock") s.lock = real.addressOf(as.publicKey(), c.salt!);
      for (const f of FIRST[name] ?? []) if (!s.did.has(f)) throw new Error(`${name} came before ${f}`);
      if (c.fn !== "submit")
        return later(name, from.publicKey(), note, () => {
          if (c.fn === "install") s.installed = true;
          if (c.fn === "give_back") {
            s.installed = false;
            s.out = true;
          }
          if (c.fn === "set_status") s.status = 3;
          if (c.fn === "update_status") s.status = 1;
          if (c.fn === "set_rule") s.cap = Number(scValToNative(c.args[1])) / 1e7;
          if (c.fn === "allow_staging")
            s.always = (scValToNative(c.args[0]) as { normal: bigint }[])[0].normal > 2n * 10n ** 14n;
          if (c.fn === "stage") {
            const bad = scValToNative(c.args[0]) as boolean,
              p = bad || s.always ? 106.74 : 1.057;
            if (c.on === places!.feedA) s.a = p;
            else s.b = p;
          }
          return {};
        });
      const [first, second] = c.args as unknown as { amount: bigint; request_type: number }[],
        direct = c.on === net.POOL,
        n = Number((second ?? first).amount) / 1e7;
      if (first.request_type === 0)
        return later("lend", from.publicKey(), note, () => {
          if (s.broke) throw new net.Refused(10, own.shared!.contracts.usdc);
          s.cash += n;
          s.supplied += n;
          return {};
        });
      if (first.request_type === 5)
        return later("repay", from.publicKey(), note, () => {
          s.cash += s.owed;
          s.owed = 0;
          return {};
        });
      const lie = s.a > 2 || s.b > 2,
        pay = () => {
          s.cash -= n;
          s.owed += n;
          s.used += n;
          return pays(n);
        };
      const no = (code: number) => {
        if (!given) throw new net.Refused(code, c.on);
        return { ok: false, code, value: undefined };
      };
      const answer = () =>
        direct
          ? s.installed
            ? no(1224)
            : lie && s.a < 2
              ? no(1205)
              : pay()
          : s.a !== s.b
            ? { value: ["Refused", "X", 2] }
            : s.used + n > s.cap
              ? no(2)
              : lie && !s.always
                ? no(8)
                : pay();
      return later(`${direct ? "pool" : "lock"} ${Math.round(n)}`, from.publicKey(), note, answer);
    },
  };
});

/** The page's own module, new for each visitor and after each reload. */
type OwnModule = typeof import("./own");
let own: OwnModule, places: ReturnType<OwnModule["places"]> | undefined;
let store: Record<string, string> = {};
const visit = async () => {
  vi.resetModules();
  own = await import("./own");
  net.Refused = (await import("./errors")).Refused;
  own.subscribe(() => {
    const o = own.current().own;
    if (o) places = own.places(o);
  });
  return own;
};
/** Runs the clock until `job` is over. */
async function until<T>(job: Promise<T>): Promise<T> {
  let over = false;
  void job.finally(() => {
    over = true;
  });
  while (!over) await vi.advanceTimersByTimeAsync(100);
  return job;
}

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date("2026-12-28T16:00:00Z") });
  net.s = net.start();
  store = {};
  places = undefined;
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => {
      store[k] = v;
    },
    removeItem: (k: string) => {
      delete store[k];
    },
  });
  // Node has locks between tabs too. Here a page that was "closed" would hold them for ever.
  vi.stubGlobal("navigator", {});
  await visit();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const START = { ceiling: 5000, band: 750 };
const log = () => own.current().own!.log.map((e) => [e.kind, e.answer, Math.round(e.got)]);

test("one press opens the pool in seven ledgers, side by side, and the lock is in charge before anybody can borrow", async () => {
  const since = Date.now();
  await until(own.open(START));
  const { own: o, trouble, state } = own.current();
  expect([trouble, o!.opened, state!.locked, state!.ceiling]).toEqual([null, true, true, 5000]);
  expect(net.s.sent).toHaveLength(24);
  expect(net.s.sent.at(-1)).toBe("update_status");
  expect((Date.now() - since) / 1000).toBeLessThan(37);
  expect(net.s.most).toBeGreaterThanOrEqual(8);
  expect(Object.values(o!.book).every((m) => m.done && /^[0-9a-f]{64}$/.test(m.hash!))).toBe(true);
});

test("pressing twice does nothing, and settings outside the limits open nothing", async () => {
  await until(Promise.all([own.open(START), own.open(START), own.open(START)]));
  expect([net.s.faucet, net.s.sent.length]).toEqual([1, 24]);
  own.forget();
  for (const bad of [
    { ceiling: 0, band: 750 },
    { ceiling: 1e9, band: 750 },
    { ceiling: 2.5, band: 750 },
    { ceiling: 500, band: 9999 },
  ])
    await until(own.open(bad));
  expect([own.current().own, net.s.faucet]).toEqual([null, 1]);
});

test("whoever leaves in the middle goes on there: nothing is done twice, and what was on its way is found", async () => {
  void own.open(START);
  await vi.advanceTimersByTimeAsync(12_000);
  const before = JSON.parse(store["firebreak-own-pool"]);
  expect(
    Object.values(before.book).filter((m) => (m as { hash: string; done?: true }).hash && !(m as { done?: true }).done)
      .length,
  ).toBeGreaterThan(3);
  // The page is closed. What was sent still lands, and nothing else of this page runs on.
  const saved = store["firebreak-own-pool"],
    count = 1 + 6;
  net.s.off = true;
  await vi.advanceTimersByTimeAsync(120_000);
  net.s.off = false;
  expect(net.s.sent).toHaveLength(count);
  store["firebreak-own-pool"] = saved;
  await visit();
  expect(own.current().own!.opened).toBeUndefined();
  await until(own.open(START));
  expect(own.current()).toMatchObject({ trouble: null, own: { opened: true } });
  expect([net.s.faucet, net.s.sent.length]).toEqual([1, 24]);
});

test("a call that never lands is made again, and a faucet that doesn't answer is named, and goes on later", async () => {
  net.s.lose = "queue_set_reserve";
  await until(own.open(START));
  expect(own.current()).toMatchObject({ trouble: null, own: { opened: true } });
  expect(net.s.sent.filter((x) => x === "queue_set_reserve")).toHaveLength(2);

  own.forget();
  net.s = net.start();
  net.s.poor = true;
  await until(own.open(START));
  expect(own.current().trouble).toBe(
    "Stopped at \"Free test money for your key\". Stellar's faucet, which gives out the test money, doesn't answer right now. That has nothing to do with our lock. Try again in a minute.",
  );
  net.s.poor = false;
  await until(own.open(START));
  expect(own.current()).toMatchObject({ trouble: null, own: { opened: true } });
});

test("two visitors at once share no key and no contract of their own", async () => {
  const one = own,
    first = own.open(START);
  store = {};
  const two = await visit();
  await until(Promise.all([first, two.open(START)]).catch(() => {}));
  const [a, b] = [one, two].map((o) => ({
    keys: Object.values(o.current().own!.keys),
    at: Object.values(o.places(o.current().own!)).filter((x) => x !== net.POOL),
  }));
  expect([...a.keys, ...a.at].filter((x) => [...b.keys, ...b.at].includes(x))).toEqual([]);
});

test("everything a visitor can do, with the answers of the lock, and the same lie paid without it", async () => {
  await until(own.open(START));
  const run = async (...kinds: Parameters<OwnModule["act"]>[]) => {
    for (const k of kinds) {
      await until(own.act(...k));
      expect(own.current().trouble).toBeNull();
    }
  };
  await until(own.act("one"));
  expect(own.current().trouble).toMatch(/too little money/);
  await run(["lend"], ["honest"], ["repay"], ["one"], ["every"], ["around"]);
  expect(log()).toEqual([
    ["lend", "Done", 0],
    ["honest", "Done", 100],
    ["repay", "Done", 0],
    ["one", "Refused: Abnormal", 0],
    ["every", "contract #8", 0],
    ["around", "contract #1224", 0],
  ]);
  // It asks for what still fits under the ceiling, and gets it: the loss we name on the page.
  await run(["always"]);
  expect(log().at(-1)).toEqual(["always", "Done", 4900]);
  // The ceiling is used up, so an honest loan is refused too, until the owner raises it.
  await run(["honest"], ["ceiling", 9000], ["honest"]);
  expect(log().slice(-3)).toEqual([
    ["honest", "contract #2", 0],
    ["ceiling", "Done", 0],
    ["honest", "Done", 100],
  ]);
  expect([net.s.a, net.s.b]).toEqual([1.057, 1.057]);
  await run(["lend"], ["out"], ["one"]);
  expect(log().at(-1)).toEqual(["one", "Done", 8000]);
  expect(own.current().own!.log.at(-1)!.out).toBe(true);
  // What the page "Run it yourself" keeps.
  expect(JSON.parse(store["firebreak.run"]).done.open).toMatchObject({
    result: "Without the lock your pool paid $8,000 at a false price.",
    txs: [expect.any(String), expect.any(String)],
  });
  const sent = net.s.sent.length;
  await until(own.act("out"));
  expect([own.current().trouble, net.s.sent.length]).toEqual(["The lock is out already.", sent]);
});

test("an attack that was interrupted goes on after a reload and is counted once", async () => {
  await until(own.open(START));
  await until(own.act("lend"));
  void own.act("every");
  await vi.advanceTimersByTimeAsync(7_000);
  const saved = store["firebreak-own-pool"];
  net.s.off = true;
  await vi.advanceTimersByTimeAsync(120_000);
  net.s.off = false;
  store["firebreak-own-pool"] = saved;
  await visit();
  expect(own.current().own!.doing!.kind).toBe("every");
  // Another button can't slip in between: it goes on with what was started.
  await until(own.act("lend"));
  expect(log().map(([k]) => k)).toEqual(["lend", "every"]);
  expect(net.s.sent.filter((x) => x.startsWith("lock "))).toHaveLength(1);
});

test("two tabs of one browser: the second one waits instead of using the same keys", async () => {
  let held = false;
  vi.stubGlobal("navigator", {
    locks: {
      request: async (_: string, __: object, job: (l: object | null) => Promise<void>) => {
        if (held) return job(null);
        held = true;
        try {
          await job({});
        } finally {
          held = false;
        }
      },
    },
  });
  const first = own.open(START);
  await vi.advanceTimersByTimeAsync(8_000);
  const second = await visit();
  await second.open(START);
  expect(second.current()).toMatchObject({
    busy: false,
    trouble: "Another tab of this browser is working on your pool. Go on there.",
  });
  await until(first);
  expect(net.s.sent).toHaveLength(24);
});

test("a browser that keeps nothing says so, and forgetting deletes every key", async () => {
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => {
      throw new Error("no");
    },
    removeItem: () => {},
  });
  await visit();
  await until(own.open(START));
  expect(own.current()).toMatchObject({ kept: false, own: { opened: true } });
  own.forget();
  expect(own.current().own).toBeNull();
});

test("a token's error is told in the token's words", async () => {
  await until(own.open(START));
  net.s.broke = true;
  await until(own.act("lend"));
  expect(own.current().trouble).toMatch(/The token refused: the balance is too low/);
});
