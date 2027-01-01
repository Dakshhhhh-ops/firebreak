// What the owners of a pool read before they sign, for every kind of owner, word by word: test/planted.install.txt.
// A wrong name, order or address there costs them the pool, so a change of a sentence has to be a decision.
// After one: npx vitest run planted.install -u, and read the difference.
import { expect, test } from "vitest";
import type { PoolRow } from "../../../census/src/pool";
import {
  controlOf,
  exits,
  INSTALL,
  installSteps,
  isPlaceholder,
  keepAndGive,
  moneyLine,
  ownerCalls,
  ROUTE,
  type Step,
  whoSigns,
  why,
} from "./install";

const id = (c: string) => `C${c.repeat(55)}`,
  G = `G${"O".repeat(55)}`;
const account = (weights: number[], med = 2) => ({
  exists: true,
  signers: weights.map((weight, i) => ({ key: `G${i}`, weight })),
  thresholds: { low: 1, med, high: 3 },
  locked: false,
  can_sign: weights.reduce((a, b) => a + b, 0) >= med,
});
const locked = { exists: true, signers: [], thresholds: null, locked: true, can_sign: false };
const pool = (p: object) =>
  ({ name: "P", id: id("P"), admin: id("A"), admin_type: "contract", can_install: "yes", ...p }) as unknown as PoolRow;
const owned = (owner_control: object) =>
  pool({ install_route: "status-admin-ownership", contract: { owner: G, wasm: "ab".repeat(32), owner_control } });
const pools: Record<string, PoolRow> = {
  "a contract, owned by three keys of which two sign": owned({ admin_type: "account", account: account([1, 1, 1]) }),
  "a contract, owned by one key": owned({ admin_type: "account", account: account([2, 0]) }),
  "a contract, owned by an account without enough keys": owned({ admin_type: "account", account: account([1]) }),
  "a contract, owned by voters": owned({ admin_type: "governor", governor: {} }),
  "an account": pool({ install_route: "admin-key", admin: G, admin_type: "account", account: account([1, 1, 1]) }),
  voters: pool({ install_route: "governor-vote", admin_type: "governor", governor: {} }),
  "Firebreak itself": pool({ install_route: null }),
  "an account that is locked": pool({
    install_route: "none",
    can_install: "no",
    admin: G,
    admin_type: "account",
    account: locked,
  }),
  "a contract that nobody owns": pool({ install_route: "none", can_install: "no" }),
  "a contract that we can't read": pool({ install_route: "unclear", can_install: "unclear" }),
  "an account whose keys are too weak": pool({
    install_route: "unclear",
    can_install: "unclear",
    admin: G,
    admin_type: "account",
    account: account([1]),
  }),
  "nothing that we know": pool({ install_route: "unclear", can_install: "unclear", admin_type: "unknown" }),
  nobody: pool({ install_route: "unclear", can_install: "unclear", admin: null, admin_type: "account" }),
};

const step = (s: Step, i: number) =>
  [
    `${i + 1}. ${s.title ?? "-"} | ${s.who} | ${s.on} | ${s.id} | ${s.call}${s.signs === undefined ? "" : ` | ${s.signs} signatures`}`,
    ...s.args.map(([name, value]) => `     ${name} = ${value}`),
    `   ${s.what}`,
    ...(s.command ? [s.command] : []),
  ].join("\n");
const list = (head: string, lines: string[]) => [`${head}:`, ...lines.map((l) => `- ${l}`)].join("\n");

test("every owner reads what is written down here", async () => {
  const text = [
    list(
      "Answers",
      Object.entries(INSTALL).map((x) => x.join(" = ")),
    ),
    list(
      "Ways",
      Object.entries(ROUTE).map((x) => x.join(" = ")),
    ),
  ];
  for (const [name, p] of Object.entries(pools)) {
    text.push(
      `\n======== In charge: ${name}`,
      `Why: ${why(p)}`,
      `Who signs: ${whoSigns(p)}`,
      `In control: ${JSON.stringify(controlOf(p)?.id ?? null)}`,
    );
    for (const assets of [[id("X")], [id("X"), id("Y")]]) {
      const steps = installSteps(p, assets);
      text.push(`---- ${assets.length} asset(s): ${ownerCalls(steps, assets.length)}`, ...steps.map(step));
    }
    const { keep, give } = keepAndGive(p.contract || p.install_route !== "status-admin-ownership" ? p : pools.voters),
      { overrule, takeBack } = exits(p);
    text.push(list("Keep", keep), list("Give", give), list("Overrule", overrule), list("Take back", takeBack));
  }
  await expect(`${text.join("\n")}\n`).toMatchFileSnapshot("../../test/planted.install.txt");
});

test("what is not an address yet, and what a pool holds", () => {
  expect(["<x>", "x<", ""].map(isPlaceholder)).toEqual([true, false, false]);
  const m = {
    supplied_usd: 2_500_000,
    borrowed_usd: 1_000,
    held_usd: 10,
    not_priced: [] as string[],
  } as never as Parameters<typeof moneyLine>[0];
  expect([moneyLine(m), moneyLine({ ...m, not_priced: ["A", "B"] }, false)]).toMatchInlineSnapshot(`
    [
      "People have supplied $2.50 million to this pool and borrowed $1,000. It holds $10 right now.",
      "People had supplied $2.50 million to this pool and borrowed $1,000. It held $10. Not counted, because the pool's price source gives no usable price: A, B.",
    ]
  `);
  expect(installSteps(pool({ install_route: null }), ["x"])).toEqual([]);
  expect(installSteps(pool({ install_route: "admin-key", admin: null }), ["x"])).toEqual([]);
});
