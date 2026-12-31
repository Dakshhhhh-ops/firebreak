// The protocol, line by line, on real recorded answers of mainnet (packages/web/test), so it runs offline.
import { readFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import { expect, test } from "vitest";
import { type Recording, replayTransport } from "../../census/src/transport";
import { jumped } from "../../cli/test/recorded";
import { handle, serve, TOOLS } from "../src/server";

const pool = JSON.parse(
  readFileSync(new URL("../../web/test/verdict-recorded.json", import.meta.url), "utf8"),
) as Recording;
const prices = JSON.parse(readFileSync(new URL("../../web/test/price-recorded.json", import.meta.url), "utf8")) as {
  rec: Recording;
  time: number;
};
const closed = Number(
  (Object.entries(pool).find(([k]) => k.includes("getHealth"))![1] as { latestLedgerCloseTime: string })
    .latestLedgerCloseTime,
);
const onPool = { transport: replayTransport(pool), clock: () => closed + 5 };
const onPrice = { transport: replayTransport(prices.rec), clock: () => prices.time };
/** An answer as a client reads it: through JSON. */
const ask = async (m: unknown, o = {}) => JSON.parse(JSON.stringify(await handle(m, o)));
const callTool = (name: string, args: object, o = {}) =>
  ask({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name, arguments: args } }, o);

test("a client's first steps: initialize, the initialized notice, then the three read-only tools", async () => {
  const init = await ask({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  expect(init!.result).toMatchObject({
    protocolVersion: "2025-06-18",
    capabilities: { tools: {} },
    serverInfo: { name: "firebreak-mcp", version: "0.1.0" },
  });
  expect(
    (await ask({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "1999-01-01" } }))!.result
      .protocolVersion,
  ).toBe("2025-11-25");
  expect(await ask({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
  const list = await ask({ jsonrpc: "2.0", id: 3, method: "tools/list" });
  expect(list!.result.tools.map((t: { name: string }) => t.name)).toEqual([
    "check_price",
    "would_lock_refuse",
    "explain_refusal",
  ]);
  for (const t of TOOLS) expect(t.annotations.readOnlyHint).toBe(true);
  expect((await ask({ jsonrpc: "2.0", id: 4, method: "nope" }))!.error.code).toBe(-32601);
});

test("check_price and would_lock_refuse answer from the same code as the command", async () => {
  const price = (await callTool("check_price", { asset: "XLM" }, onPrice))!.result;
  expect(price.isError).toBe(false);
  expect(price.content[0].text).toMatch(/^XLM: the lock would let it through now\./);
  expect(price.structuredContent).toMatchObject({ refuses: false, code: null, verdict: "ok" });

  const whole = (await callTool("would_lock_refuse", { pool: "FixedV2.1" }, onPool))!.result;
  expect(whole.content[0].text).toContain("the lock would let every price through now");
  const one = (await callTool("would_lock_refuse", { pool: "FixedV2.1", asset: "usdc" }, onPool))!.result;
  expect(one.content[0].text).toMatch(/^FixedV2\.1, USDC: passes\./);
  expect(one.structuredContent).toMatchObject({ refuses: false, code: null, symbol: "USDC" });
  const none = (await callTool("would_lock_refuse", { pool: "FixedV2.1", asset: "BTC" }, onPool))!.result;
  expect([none.isError, none.content[0].text]).toEqual([true, "FixedV2.1 has no asset BTC. It has XLM, USDC, EURC."]);
});

test("explain_refusal works offline; wrong input is a tool error, not a crash", async () => {
  expect((await callTool("explain_refusal", { code: 7302 }))!.result.content[0].text).toMatch(/^7302 Abnormal: /);
  expect((await callTool("explain_refusal", { code: "too_old" }))!.result.content[0].text).toMatch(/^7303 /);
  expect((await callTool("explain_refusal", { code: 42 }))!.result.isError).toBe(true);
  expect((await callTool("check_price", {}))!.result).toMatchObject({ isError: true });
  expect((await callTool("would_lock_refuse", {}))!.result.content[0].text).toBe("Give pool, asset, or both.");
  expect((await callTool("no_such_tool", {}))!.error.code).toBe(-32602);
});

test("over stdio: one answer per line, broken JSON answered, nothing else on stdout", async () => {
  const input = new PassThrough(),
    output = new PassThrough();
  let written = "";
  output.on("data", (d) => (written += d));
  const done = serve(input, output, onPrice);
  input.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n{not json}\n');
  input.write(
    '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"explain_refusal","arguments":{"code":7304}}}\n',
  );
  await new Promise((ok) => setTimeout(ok, 50));
  await done();
  // Answers may come in any order: the parse error goes out at once, a tool call when it is done.
  const lines = written
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l)),
    byId = (id: number | null) => lines.find((l) => l.id === id);
  expect(lines).toHaveLength(3);
  expect(byId(1).result).toEqual({});
  expect(byId(null).error.code).toBe(-32700);
  expect(byId(2).result.content[0].text).toMatch(/^7304 NoSecondSource/);
});

test("params that are null or not an object are answered, not a crash", async () => {
  const init = await ask({ jsonrpc: "2.0", id: 1, method: "initialize", params: null });
  expect(init!.result.protocolVersion).toBe("2025-11-25");
  const call = await ask({ jsonrpc: "2.0", id: 2, method: "tools/call", params: null });
  expect(call!.error.code).toBe(-32602);
  const args = await ask({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "check_price", arguments: 5 },
  });
  expect(args!.result.isError).toBe(true);
  expect(await ask(null)).toMatchObject({ error: { code: -32600 } });
});

test("would_lock_refuse with one asset of a pool: the refused one gets its code, the others pass", async () => {
  const o = { transport: jumped(), clock: () => closed + 5 };
  const xlm = (await callTool("would_lock_refuse", { pool: "FixedV2.1", asset: "XLM" }, o)).result;
  expect(xlm.content[0].text).toMatch(/^FixedV2\.1, XLM: refused, 7302 Abnormal\./);
  expect(xlm.structuredContent).toMatchObject({ refuses: true, code: 7302, symbol: "XLM" });
  const usdc = (await callTool("would_lock_refuse", { pool: "FixedV2.1", asset: "USDC" }, o)).result;
  expect(usdc.structuredContent).toMatchObject({ refuses: false, code: null });
  const asset = (await callTool("check_price", { asset: "FixedV2.1" }, o)).result;
  expect([asset.isError, asset.content[0].text]).toEqual([
    true,
    "FixedV2.1 is a pool, not an asset. Use would_lock_refuse with pool.",
  ]);
});
