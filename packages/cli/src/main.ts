// The command line: reads the arguments, prints the help, runs check() for each target and picks the exit code.
import { check, lockTtl, NOTICE } from "./check";
import { watch, WATCH_HELP, type WatchOpts } from "./watch";

export const HELP = `Would Firebreak's lock refuse this price on Stellar's main network now, and why?

  firebreak-check <asset|pool>...   XLM, USDC, EURC, BTC, a token's address (C...), a Blend v2 pool's address,
                                    or a pool's name: FixedV2.1, FixedV2, YieldBloxV2, Orbit, Forex, Etherfuse
  --json                            one JSON object per line
  watch <pool> [--address G...]     a lender alarm: reads the pool again and again and alerts on a refusal

It reads the feed's last 20 prices and a second source if there is one, from two public Stellar servers.
Then one line says until when the test network keeps the demos' lock v3 (not with --json).
No key, no account, nothing is signed, nothing is sent to us.
Ends with 0 when it answered, whether the lock would let the price through or refuse it.
Ends with 2 when it could not read the network or the command was wrong; it then says why.

${NOTICE}`;

/** Runs the command and gives its exit code. */
export async function run(args: string[], print: (line: string) => void, o: WatchOpts = {}): Promise<number> {
  if (args[0] === "watch") {
    if (args.includes("--help") || args.includes("-h")) return (print(WATCH_HELP), 0);
    return watch(args.slice(1), print, o);
  }
  if (args.includes("--help") || args.includes("-h")) {
    print(HELP);
    return 0;
  }
  const wrong = args.find((a) => a.startsWith("-") && a !== "--json"),
    targets = args.filter((a) => !a.startsWith("-"));
  if (wrong || !targets.length) {
    print(`${wrong ? `There is no option ${wrong}.` : "Name an asset or a pool."}\n\n${HELP}`);
    return 2;
  }
  let code = 0;
  for (const t of targets) {
    const r = await check(t, o);
    if (r.refuses === null) code = 2;
    print(
      args.includes("--json")
        ? JSON.stringify({ target: r.target, kind: r.kind, refuses: r.refuses, code: r.code, ...r.answer })
        : r.line,
    );
  }
  if (!args.includes("--json")) {
    const ttl = await lockTtl(o);
    if (ttl) print(ttl);
  }
  return code;
}
