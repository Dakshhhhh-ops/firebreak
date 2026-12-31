// `firebreak-check watch <pool>`: reads the pool's prices again and again, runs the same rule as the lock, prints a line per round,
// and alerts when the rule would refuse a price. With --webhook it POSTs the alert to the user's own URL, and nowhere else.
import { StrKey } from "@stellar/stellar-sdk";
import { MAINNET_RPC } from "../../census/src/chain";
import { liveTransport } from "../../census/src/transport";
import {
  alertOf,
  isAlert,
  poolName,
  readSupply,
  type Round,
  roundOf,
  type Supply,
  supplyLine,
  verdictLine,
} from "./alarm";
import { check, type Opts } from "./check";

export interface WatchOpts extends Opts {
  sleep?: (ms: number) => Promise<void>;
  post?: (url: string, body: unknown) => Promise<{ ok: boolean; status: number }>;
  /** Stop after this many readings. --once is 1. */
  rounds?: number;
}

export const WATCH_HELP = `firebreak-check watch <pool> [--address G...] [--webhook URL] [--every SECONDS] [--once] [--json]

  Reads the pool's prices every 15 s (--every, at least 10), runs the lock's frozen rule on them and prints a line for each
  new price round. When the rule would refuse a price it prints ALERT, once until the refusal changes.
  --address   also shows what this address has supplied to the pool, and its dollar value at the pool's own prices.
  --webhook   your own URL: each alert is POSTed there as short JSON. Nothing is sent anywhere else.
  --once      one reading, then stop. With --json, one JSON object, for scripts and scheduled jobs.
It only warns: it stops nothing, and the rule also gives false alarms. Read-only, nothing signed. Not advice.`;

const value = (args: string[], name: string) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : (args[i + 1] ?? "");
};
const webUrl = (u: string) => {
  try {
    return ["https:", "http:"].includes(new URL(u).protocol);
  } catch {
    return false;
  }
};
const post = async (url: string, body: unknown) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });

export async function watch(args: string[], print: (line: string) => void, o: WatchOpts = {}): Promise<number> {
  const address = value(args, "--address"),
    webhook = value(args, "--webhook"),
    every = Number(value(args, "--every") ?? 15),
    json = args.includes("--json"),
    once = args.includes("--once");
  const valued = new Set(["--address", "--webhook", "--every"]);
  const rest = args.filter((a, i) => !valued.has(args[i - 1]) && !valued.has(a) && !["--json", "--once"].includes(a));
  const wrong =
    rest.length !== 1 || rest[0].startsWith("-")
      ? "Name one pool."
      : address !== undefined && !(StrKey.isValidEd25519PublicKey(address) || StrKey.isValidContract(address))
        ? "--address must be an account (G...) or a contract (C...)."
        : webhook !== undefined && !webUrl(webhook)
          ? "--webhook must be an http or https URL."
          : !(every >= 10)
            ? "--every must be 10 seconds or more."
            : null;
  if (wrong) {
    print(`${wrong}\n\n${WATCH_HELP}`);
    return 2;
  }
  const [pool] = rest,
    sleep = o.sleep ?? ((ms) => new Promise((go) => setTimeout(go, ms))),
    send = o.post ?? post,
    limit = once ? 1 : (o.rounds ?? Infinity),
    supplyT = o.transport ?? liveTransport({}, 4, MAINNET_RPC);
  const supply = async (id: string): Promise<Supply | null> =>
    address ? readSupply(supplyT, id, address).catch(() => null) : null;

  let before: Round | null = null,
    code = 0;
  for (let n = 0; n < limit; n++) {
    if (n) await sleep(every * 1000);
    const r = await check(pool, o);
    if (r.kind !== "pool" || r.refuses === null) {
      print(r.kind === "pool" ? r.line : `${pool}: not a Blend pool the rule can read.`);
      code = 2;
      if (r.kind !== "pool") return code;
      continue;
    }
    const now = roundOf(r.answer);
    const alert = isAlert(before, now);
    const s = (n === 0 || alert) && address ? await supply(now.pool) : null;
    if (json) print(JSON.stringify({ ...now, alert, ...(s && { supply: s }) }));
    else {
      if (n === 0) print(`Watching ${poolName(now)}. Each line is one price round.`);
      if (n === 0 || now.round !== before?.round || alert || (before?.refused.length && !now.refused.length))
        print(verdictLine(now));
      if (n === 0 && address) print(s ? supplyLine(s) : "The address's supply could not be read.");
    }
    if (alert) {
      const a = alertOf(now, s);
      if (!json) print(`ALERT ${a.text}${s && n > 0 ? `\n  ${supplyLine(s)}` : ""}`);
      if (webhook)
        await send(webhook, a.json).then(
          (x) => !json && print(`  Sent to your webhook: HTTP ${x.status}.`),
          (e) => print(`  Your webhook could not be reached: ${e instanceof Error ? e.message : e}.`),
        );
    }
    before = now;
  }
  return code;
}
