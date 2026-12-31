// An MCP server over stdio: would Firebreak's lock refuse a price on Stellar's main network now, and why? Reads only.
// The same code as the firebreak-check command (packages/cli/src/check.ts). Messages are JSON-RPC 2.0, one per line.
import { check, codeOf, explain, NOTICE, type Opts, REFUSALS } from "../../cli/src/check";

export const VERSION = "0.1.0";
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true };
const target = (what: string) => ({ type: "string", minLength: 1, maxLength: 56, description: what });

export const TOOLS = [
  {
    name: "check_price",
    title: "Check a price",
    description: `Reads one asset's last 20 prices on Stellar's main network, and a second source if there is one, and says whether Firebreak's frozen rule would let the newest price through now. ${NOTICE}`,
    inputSchema: {
      type: "object",
      properties: { asset: target("XLM, USDC, EURC, BTC, EUR, or a token's contract address (C...)") },
      required: ["asset"],
      additionalProperties: false,
    },
    annotations: { ...readOnly, openWorldHint: true },
  },
  {
    name: "would_lock_refuse",
    title: "Would the lock refuse?",
    description: `Whether the lock would refuse now, with the refusal code (7302, 7303 or 7304) and the reason. Give a Blend v2 pool (its address or a name such as FixedV2.1) to judge each of its prices, optionally only one asset of it; or give only an asset. ${NOTICE}`,
    inputSchema: {
      type: "object",
      properties: {
        pool: target("A Blend v2 pool's address, or FixedV2.1, FixedV2, YieldBloxV2, Orbit, Forex, Etherfuse"),
        asset: target("An asset's name or its token address; with pool, only this asset of the pool"),
      },
      additionalProperties: false,
    },
    annotations: { ...readOnly, openWorldHint: true },
  },
  {
    name: "explain_refusal",
    title: "Explain a refusal",
    description:
      "Offline: what a refusal code (7302, 7303, 7304) or a reason word from an answer (such as jumped or Stale) means.",
    inputSchema: {
      type: "object",
      properties: { code: { type: ["integer", "string"], description: "7302, 7303, 7304, or a reason word" } },
      required: ["code"],
      additionalProperties: false,
    },
    annotations: { ...readOnly, openWorldHint: false },
  },
];

type Json = Record<string, unknown>;
/** A message, its params or a tool's arguments as an object: whatever a client sent, so anything else counts as empty. */
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const text = (t: string, isError = false, structuredContent?: Json) => ({
  content: [{ type: "text", text: t }],
  ...(structuredContent && { structuredContent }),
  isError,
});
class Invalid extends Error {}

const str = (args: Json, key: string, need: boolean) => {
  const v = args[key];
  if (v === undefined && !need) return undefined;
  if (typeof v !== "string" || !v.trim() || v.length > 56)
    throw new Invalid(`${key} must be a name or a contract address.`);
  return v.trim();
};

async function call(name: string, args: Json, o: Opts) {
  if (name === "explain_refusal") {
    const c = args.code;
    const e = typeof c === "number" || typeof c === "string" ? explain(c) : null;
    if (!e) return text(`No such refusal. The codes are ${Object.keys(REFUSALS).join(", ")}.`, true);
    return text(e);
  }
  if (name === "check_price") {
    const r = await check(str(args, "asset", true)!, o);
    if (r.kind === "pool") return text(`${r.target} is a pool, not an asset. Use would_lock_refuse with pool.`, true);
    return text(r.line, r.refuses === null, { refuses: r.refuses, code: r.code, ...r.answer });
  }
  if (name === "would_lock_refuse") {
    const pool = str(args, "pool", false),
      asset = str(args, "asset", false);
    if (!pool && !asset) throw new Invalid("Give pool, asset, or both.");
    const r = await check((pool ?? asset)!, o);
    if (pool && r.kind !== "pool" && r.refuses !== null)
      return text(`${pool} is not a Blend v2 pool: no Blend v2 pool factory says it made it.`, true);
    // r.kind is "pool" here whenever pool is given; the check only tells the compiler.
    if (!pool || r.refuses === null || r.kind !== "pool" || !asset)
      return text(r.line, r.refuses === null, { refuses: r.refuses, code: r.code, ...r.answer });
    // One asset of the pool, by its name or its address.
    const a = r.answer.assets.find((x) => x.asset === asset || String(x.symbol).toLowerCase() === asset.toLowerCase());
    if (!a)
      return text(
        `${r.answer.name ?? pool} has no asset ${asset}. It has ${r.answer.assets.map((x) => x.symbol).join(", ")}.`,
        true,
      );
    const line = r.line
      .split("\n")
      .find((l) => l.startsWith(`  ${a.symbol}:`))!
      .trim();
    const refuses = a.reason === "no_feed" ? false : a.verdict !== "ok",
      code = refuses ? codeOf(a.reason) : null;
    return text(`${r.answer.name ?? pool}, ${line}`, false, {
      refuses,
      code,
      pool: r.answer.pool,
      ledger: r.answer.ledger,
      time: r.answer.time,
      ...a,
    });
  }
  throw new Invalid(`There is no tool ${name}.`);
}

/** One JSON-RPC message in, its answer out, or null for a notification. */
export async function handle(msg: unknown, o: Opts = {}): Promise<Json | null> {
  const { jsonrpc, id, method } = obj(msg),
    params = obj(obj(msg).params);
  const reply = (result: Json) => ({ jsonrpc: "2.0", id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
  if (jsonrpc !== "2.0" || typeof method !== "string") return fail(-32600, "Not a JSON-RPC 2.0 request.");
  if (id === undefined) return null;
  switch (method) {
    case "initialize":
      return reply({
        protocolVersion: PROTOCOLS.find((v) => v === params.protocolVersion) ?? PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "firebreak-mcp", title: "Firebreak price check", version: VERSION },
        instructions: `Ask whether Firebreak's lock would refuse a price on Stellar's main network now. ${NOTICE}`,
      });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
    case "tools/call":
      try {
        return reply(await call(String(params.name), obj(params.arguments), o));
      } catch (e) {
        if (e instanceof Invalid)
          return TOOLS.some((t) => t.name === params.name) ? reply(text(e.message, true)) : fail(-32602, e.message);
        return reply(text(`Nothing was judged: ${(e as Error)?.message ?? e}`, true));
      }
    default:
      return fail(-32601, `There is no method ${method}.`);
  }
}

/** Reads stdin line by line and writes each answer to stdout. Logs go to stderr only: stdout belongs to the protocol. */
export function serve(input: NodeJS.ReadableStream, output: NodeJS.WritableStream, o: Opts = {}) {
  let buffered = "";
  const pending = new Set<Promise<void>>();
  input.setEncoding?.("utf8");
  input.on("data", (chunk: string) => {
    buffered += chunk;
    let at;
    while ((at = buffered.indexOf("\n")) >= 0) {
      const line = buffered.slice(0, at).trim();
      buffered = buffered.slice(at + 1);
      if (!line) continue;
      let msg: unknown;
      try {
        msg = JSON.parse(line);
      } catch {
        output.write(
          `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Not JSON." } })}\n`,
        );
        continue;
      }
      const p = Promise.all((Array.isArray(msg) ? msg : [msg]).map((m) => handle(m, o))).then((out) => {
        for (const a of out) if (a) output.write(`${JSON.stringify(a)}\n`);
      });
      pending.add(p);
      p.finally(() => pending.delete(p));
    }
  });
  return () => Promise.all(pending);
}
