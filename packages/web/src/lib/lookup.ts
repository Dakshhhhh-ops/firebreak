// What we say about an account. The page and /api/account both take it from here, so they can't disagree.
import { StrKey } from "@stellar/stellar-sdk";
import type { AccountCheck, InPool, NamedSource } from "../../../census/src/account";
import type { Fit } from "../../../census/src/fit";
import { OPENED_POOLS } from "../../../census/src/pool";
import { FEEDS } from "../../../census/src/prices";
import { reserveName } from "./policies";

export const isAccount = (id: string) => StrKey.isValidEd25519PublicKey(id);
/** A secret key typed by mistake must not end up in the page's address and the browser's history. */
export const typed = (text: string) => (StrKey.isValidEd25519SecretSeed(text.trim()) ? "not-an-address" : text.trim());

export const LOCK: Record<Fit["lock"], string> = {
  door: "Our lock fits this pool",
  "door+switch": "Our lock fits this pool, with a small contract in between",
  none: "Our lock doesn't fit this pool",
  unknown: "We can't tell if our lock fits this pool",
};
/** What the lock would check at a pool, and in the same breath what it would not. */
export const covers = (f: Fit) =>
  f.lock.startsWith("door")
    ? `${f.checks} A false price can still start a liquidation. Whoever takes the debt over passes only if every second source agrees and the debt is covered at the worst recent prices. If every price source lies, it held in our test, with a complete price history, until every price had been false for 95 minutes. It can give way sooner when a price has been missing for long, or right after a real, hard price move. Then only its limit per hour is left.`
    : f.checks;

export const list = (names: string[]) => names.join(", ").replace(/, ([^,]*)$/, " and $1");
const lends = (p: InPool) => p.status < 2;
export const lentTo = (p: InPool) => p.holdings.some((h) => h.lent > 0);

/** One feed we know, behind a price contract whose code we know. Anything else could compare prices without our seeing it. */
const oneFeed = (x: NamedSource) => x.kind === "feed" && !!FEEDS[x.feed!] && x.max_dev_pct !== null;

/** How a pool checks its prices, one line for the tokens it treats alike. */
export function priceChecks(prices: NamedSource[]): string[] {
  const lines = new Map<string, string[]>();
  for (const x of prices) {
    const how =
      x.kind === "fixed"
        ? "always counted as exactly 1. There is no price to check."
        : !oneFeed(x)
          ? "we can't tell how the price is checked."
          : x.max_dev_pct
            ? `one source. A price more than ${x.max_dev_pct}% away from the one before is refused once. If it comes a second time, it passes.`
            : "one source. The pool takes what it says.";
    lines.set(how, [...(lines.get(how) ?? []), reserveName(x.symbol)]);
  }
  return [...lines].map(([how, tokens]) => `${list(tokens)}: ${how}`);
}
export const NO_SECOND = "We found no second source that it compares these prices with.";
export const hasOneFeed = (prices: NamedSource[]) => prices.some(oneFeed);

/** The answer in one sentence, and what follows from it in a second one. */
export function headline({ found, failed }: AccountCheck): [string, string] {
  const deposits = found.filter(lentTo),
    open = deposits.filter(lends),
    names = (p: { name: string }[]) => list(p.map((x) => x.name)),
    many = open.length > 1;
  if (open.length) {
    const has = `This account has a deposit in ${names(open)}, which ${many ? "lend" : "lends"} today`;
    return open.every((p) => p.prices?.every(oneFeed))
      ? [
          `${has} and ${many ? "take" : "takes"} each price from one source.`,
          `If that source is wrong, ${many ? "these pools have" : "the pool has"} no second price to compare it with.`,
        ]
      : [`${has}.`, "We can't tell how every price there is checked."];
  }
  const seen = failed.filter((x) => x.has);
  if (seen.length)
    return [
      `This account has something in ${names(seen)}, but we couldn't read how much.`,
      "Try again. The other pools are below.",
    ];
  if (deposits.length)
    return [
      `This account has a deposit in ${names(deposits)}, where new loans are off today.`,
      "So nobody can take a new loan there at a false price now. People already in debt may still be able to take collateral out at one.",
    ];
  if (found.length)
    return [
      `This account has a debt in ${names(found)}, and we found no deposit.`,
      "A false price could start a liquidation of its collateral. Our lock would not stop that.",
    ];
  if (failed.length)
    return [
      `We can't answer yet, because we couldn't read ${failed.length} of the ${OPENED_POOLS.length} pools.`,
      `This account has nothing in the other ${OPENED_POOLS.length - failed.length}.`,
    ];
  return [
    `This account has nothing in the ${OPENED_POOLS.length} pools we read.`,
    "If you lend through an app's vault, the deposit is in the vault's name. Then look up the vault's address.",
  ];
}
