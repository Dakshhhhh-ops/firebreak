// GET /api/price?asset=XLM: is the price of one asset on mainnet fit to use now? Reads only. No key, no secret, nothing is sent.
import { Chain, MAINNET_RPC_BACKUP } from "../../../census/src/chain";
import { liveTransport, type Transport } from "../../../census/src/transport";
import { assetOf, NOTICE, NotListed, priceAnswer } from "../lib/price-answer";
import { type Answer, inTime, Late, serve } from "./serve";

const failed = (status: number, error: string, message: string): Answer => ({
  status,
  body: { verdict: "cannot_judge", error, message, notice: NOTICE },
});

/** The public nodes are free for everybody, so one copy of this function asks them for at most this many answers a minute. Vercel keeps each answer for a minute before it asks us again. */
export const PER_MINUTE = 60;
/** shortcut: counts per running copy, not over all of them. Enough until somebody abuses it. */
export function limiter(max = PER_MINUTE) {
  let start = -Infinity,
    used = 0;
  return (now: number) => {
    if (now - start >= 60) {
      start = now;
      used = 0;
    }
    return ++used <= max;
  };
}
const allowed = limiter();

/** The whole endpoint without the web server, so tests can run it on recorded or broken answers.
 * `&status=200`: a failure is answered with HTTP 200 and its real status in `http_status`, beside `error`. The #/price board
 * reads this way, so a token the network couldn't read is a labelled row, not an error in the visitor's console. */
export async function answer(method: string, url: string, o: Parameters<typeof judged>[2] = {}): Promise<Answer> {
  const q = new URL(url, "http://localhost").searchParams;
  if (q.getAll("status").length !== 1 || q.get("status") !== "200") return judged(method, url, o);
  q.delete("status");
  const a = await judged(method, `/?${q}`, o);
  return a.status < 400 ? a : { ...a, status: 200, body: { ...a.body, http_status: a.status } };
}
async function judged(
  method: string,
  url: string,
  o: { transport?: Transport; clock?: () => number; deadlineMs?: number; allowed?: (now: number) => boolean } = {},
): Promise<Answer> {
  if (method === "OPTIONS") return { status: 204, body: {} };
  if (method !== "GET" && method !== "HEAD")
    return { ...failed(405, "method_not_allowed", "Use GET."), headers: { Allow: "GET, HEAD, OPTIONS" } };
  const q = new URL(url, "http://localhost").searchParams,
    clock = o.clock ?? (() => Date.now() / 1000);
  if ([...q.keys()].some((k) => k !== "asset") || q.getAll("asset").length !== 1)
    return failed(400, "bad_request", "The only parameter is asset, given once. Try ?asset=XLM.");
  const of = assetOf(q.get("asset")!);
  if (!of)
    return failed(
      400,
      "bad_asset",
      "asset must be a token's contract address, C and 55 more letters and digits, or a name of up to 12 letters, such as XLM, USDC, BTC or EUR.",
    );
  if (!(o.allowed ?? allowed)(clock()))
    return {
      ...failed(
        429,
        "too_many_requests",
        "Too many requests in this minute. Nothing was judged. Try again in a minute.",
      ),
      headers: { "Retry-After": "60" },
    };
  try {
    const c = new Chain(o.transport ?? liveTransport({}, 4, MAINNET_RPC_BACKUP));
    return { status: 200, cache: true, body: await inTime(priceAnswer(c, of, clock), o.deadlineMs) };
  } catch (e) {
    if (e instanceof NotListed)
      return {
        ...failed(
          404,
          "no_price",
          "Neither Reflector nor RedStone lists a price for this. That says nothing about the asset itself. If it is a name, try the token's contract address.",
        ),
        cache: true,
      };
    if (e instanceof Late)
      return failed(504, "timeout", "Mainnet took too long to answer. This says nothing about the price. Try again.");
    // The cause goes to the log, not to the caller: it can hold a node's own error text.
    console.error("price:", (e as Error)?.message);
    return failed(
      503,
      "read_failed",
      "Mainnet could not be read, so nothing was judged. This says nothing about the price. Try again.",
    );
  }
}

export default serve(answer);
