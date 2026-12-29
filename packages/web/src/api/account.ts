// GET /api/account?address=G... or C...: what one account has in the opened pools, and how those pools check a price. Reads only. No key, no secret.
// The address is never logged here, not even in an error.
import { StrKey } from "@stellar/stellar-sdk";
import { type AccountCheck, checkAccount } from "../../../census/src/account";
import { MAINNET_RPC, MAINNET_RPC_BACKUP } from "../../../census/src/chain";
import { lockFit } from "../../../census/src/fit";
import { OPENED_POOLS, STATUS_NAMES } from "../../../census/src/pool";
import { FEEDS } from "../../../census/src/prices";
import { liveTransport, type Transport } from "../../../census/src/transport";
import { covers, hasOneFeed, headline, isAccount, NO_SECOND, priceChecks } from "../lib/lookup";
import { reserveName } from "../lib/policies";
import { type Answer, inTime, Late, serve } from "./serve";

const NOTICE =
  "Read from mainnet. No pool uses Firebreak, and no team has agreed to it. It only reads, stops nothing, and is not advice. Money in a pool's insurance fund and money inside a vault are not shown.";
const failed = (status: number, error: string, message: string): Answer => ({
  status,
  body: { error, message, notice: NOTICE },
});

function bodyOf(address: string, a: AccountCheck) {
  return {
    address,
    summary: headline(a).join(" "),
    complete: !a.failed.length,
    notice: NOTICE,
    ledger: a.ledger,
    pools: a.found.map((p) => {
      const fit = p.row && lockFit(p.row);
      return {
        pool: p.id,
        name: p.name,
        pool_status: { code: p.status, name: STATUS_NAMES[p.status] ?? null, borrowing_on: p.status <= 1 },
        tokens: p.holdings.map((h) => ({
          asset: h.asset,
          symbol: reserveName(h.symbol),
          lent: h.lent,
          borrowed: h.borrowed,
          pool_price: h.price,
        })),
        price_checks: p.prices && {
          text: [...priceChecks(p.prices), ...(hasOneFeed(p.prices) ? [NO_SECOND] : [])],
          tokens: p.prices.map((x) => ({
            asset: x.asset,
            symbol: reserveName(x.symbol),
            source: x.kind,
            feed: x.feed,
            feed_name: FEEDS[x.feed!] ?? null,
            refuses_steps_over_pct: x.max_dev_pct || null,
          })),
        },
        lock: fit && { fit: fit.lock, why: fit.why, checks: covers(fit) },
      };
    }),
    pools_read: OPENED_POOLS.length - a.failed.length,
    not_read: a.failed.map((x) => ({ pool: x.id, name: x.name, has_something: x.has || null })),
  };
}

/** The whole endpoint without the web server, so tests can run it on recorded or broken answers. */
export async function answer(
  method: string,
  url: string,
  o: { transport?: Transport; deadlineMs?: number } = {},
): Promise<Answer> {
  if (method === "OPTIONS") return { status: 204, body: {} };
  if (method !== "GET" && method !== "HEAD")
    return { ...failed(405, "method_not_allowed", "Use GET."), headers: { Allow: "GET, HEAD, OPTIONS" } };
  const q = new URL(url, "http://localhost").searchParams;
  if ([...q.keys()].join() !== "address")
    return failed(400, "bad_request", "The only parameter is address, given once.");
  const address = q.get("address")!;
  if (address.length !== 56 || !(isAccount(address) || StrKey.isValidContract(address)))
    return failed(
      400,
      "bad_address",
      "address must be an account or a contract: G or C and 55 more letters and digits.",
    );
  try {
    const a = await inTime(
      checkAccount(o.transport ?? liveTransport({}, 4, MAINNET_RPC), MAINNET_RPC_BACKUP, address),
      o.deadlineMs,
    );
    const whole = !a.failed.length && a.found.every((p) => p.row && p.prices);
    return { status: 200, cache: whole, body: bodyOf(address, a) };
  } catch (e) {
    if (e instanceof Late) return failed(504, "timeout", "Mainnet took too long to answer. Try again.");
    console.error("account: mainnet could not be read");
    return failed(503, "read_failed", "Mainnet could not be read, so nothing is known about this account. Try again.");
  }
}

export default serve(answer);
