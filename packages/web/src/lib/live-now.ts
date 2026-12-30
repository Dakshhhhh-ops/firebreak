// The start page's live panel, when the site's /api/price can't answer: the same reads as `npx firebreak-check XLM`
// (src/lib/price-answer.ts, decide.ts unchanged), run in the visitor's browser. Read-only, nothing signed.
import { Chain, MAINNET_RPC_BACKUP } from "../../../census/src/chain";
import { liveTransport, type Transport } from "../../../census/src/transport";
import { type PriceAnswer, priceAnswer } from "./price-answer";
import { Sources } from "./sources";
import { type Network, answer as verdictApi } from "../api/verdict";

/** Null: that asset could not be read, so nothing is known about its price. */
export const readNow = (
  assets: readonly string[],
  t: Transport = liveTransport({}, 3, MAINNET_RPC_BACKUP),
  clock?: () => number,
) => {
  // One Sources for all: the public node limits a visitor's requests, and each feed's list is read once.
  const c = new Chain(t),
    s = new Sources(c);
  return Promise.all(assets.map((a) => priceAnswer(c, a, clock, s).catch((): PriceAnswer | null => null)));
};

/** "Check any Blend pool", when the site's /api/verdict can't answer: the endpoint itself, which `npx firebreak-check <pool>` also runs, in the visitor's browser. */
export const readPool = (
  id: string,
  network: Network = "mainnet",
  t: Transport = liveTransport({}, 3, network === "mainnet" ? MAINNET_RPC_BACKUP : undefined),
  clock?: () => number,
) => verdictApi("GET", `/?pool=${encodeURIComponent(id)}&network=${network}`, { transport: t, clock });
