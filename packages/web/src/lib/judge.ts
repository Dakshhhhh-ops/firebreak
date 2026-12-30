// The judge wallet: keys made in this tab, test money from Stellar's faucet, and the visitor's own loan at a false price, sent through lock v3.
import { xdr } from "@stellar/stellar-sdk";
import { blendRequests, buy, dryRunLike, onTestnet, submit, throwawayKey } from "./chain";
import { answerOf } from "./door";
import { know, Refused } from "./errors";
import { money } from "./rob";

/** deployments/testnet-lock-v3.json, as packages/web/scripts/build-data.mjs writes it to generated/v3.json. */
export interface V3 {
  contracts: Record<"collateral" | "token_xlm" | "feed_a" | "feed_b" | "new_pool" | "new_lock", { id: string }>;
  asset: { code: string; issuer: string };
  collateral: string;
  loans: { amount: string }[];
}
export const asV3 = (x: unknown): V3 | null => {
  const d = x as V3 | null;
  return d?.contracts?.new_lock?.id && d.asset?.issuer && d.loans?.[0]?.amount && d.collateral ? d : null;
};

/** `you`: the wallet's address, `hash`: the visitor's loan, null if the network refused it before the ledger. `label`: the lock's name for its refusal and its number, `words`: what it means. `ms`: from the press to the answer. */
export interface Judged {
  stage: "keys" | "money" | "lie" | "loan" | "back" | "over";
  you?: string;
  hash?: string | null;
  failed?: boolean;
  answer?: string;
  label?: string;
  words?: string;
  ms?: number;
  back?: string[];
  trouble?: string;
}

/** Each press gets keys of its own, so a key that is still busy from the last press is never asked again. */
let presses = 0;

/** Never throws: what went wrong is in `trouble`. The secret keys stay in chain.ts's memory: never stored, logged or sent. */
export async function judge(d: V3, show: (news: Partial<Judged>) => void, now = () => performance.now()) {
  const start = now(),
    c = (n: keyof V3["contracts"]) => d.contracts[n].id,
    lock = c("new_lock"),
    n = ++presses;
  know("lock", lock);
  know("pool", c("new_pool"));
  know("token", c("token_xlm"), c("collateral"));
  const stage = async (key: string, feed: "feed_a" | "feed_b", bad: boolean) => {
    const r = await submit(key, c(feed), "stage", [xdr.ScVal.scvBool(bad)], () => {});
    if (!r.ok) throw new Error("The test price could not be written.");
    return r.hash;
  };
  let helpers: string[] = [],
    lied = false;
  try {
    show({ stage: "keys" });
    // Stellar's test network or nothing: the passphrase is checked before a key is made, and again before each signature.
    await onTestnet();
    const [you, a, b] = await Promise.all(["you", "a", "b"].map((r) => throwawayKey(`judge ${r} ${n}`)));
    helpers = [a, b];
    show({ stage: "money", you });
    await Promise.all([you, a, b].map(money));
    show({ stage: "lie" });
    // One ledger: your wallet buys the token it leaves as security while the two other keys make both price sources lie.
    const units = String(Math.ceil(Number(d.collateral) / 1e7));
    // All three land before going on: a key sends one transaction at a time, so setting a price back must not overtake its lie.
    const sent = await Promise.allSettled([
      buy(you, d.asset, units, "firebreak judge wallet"),
      stage(a, "feed_a", true),
      stage(b, "feed_b", true),
    ]);
    lied = sent.slice(1).some((s) => s.status === "fulfilled");
    const failed = sent.find((s) => s.status === "rejected");
    if (failed) throw failed.reason;
    show({ stage: "loan" });
    const args = (amount: string) =>
      blendRequests(you, [
        { address: c("collateral"), amount: BigInt(d.collateral), request_type: 2 },
        { address: c("token_xlm"), amount: BigInt(amount), request_type: 4 },
      ]);
    const big = d.loans[0].amount;
    // The lock fails the whole call, so the network's dry run gives nothing to send. A tiny loan's does, and with it the refusal lands on the ledger as a failed transaction.
    const r = await dryRunLike(you, lock, "submit", args(big), 3, args("1000")[3])
      .then((sim) => submit(you, lock, "submit", args(big), () => {}, sim))
      .catch((e) => {
        if (e instanceof Refused) return { hash: null, ok: false, code: e.code, by: e.by, value: undefined };
        throw e;
      });
    const refusal = r.code === null ? null : new Refused(r.code, r.by);
    show({
      hash: r.hash,
      failed: !r.ok,
      answer: answerOf(r),
      label: refusal?.label,
      words: refusal?.message,
      ms: Math.round(now() - start),
    });
  } catch (e) {
    show({ trouble: (e as Error)?.message ?? String(e) });
  }
  if (lied) {
    show({ stage: "back" });
    // The sources go back to true prices for the next visitor. `stage` rewrites the whole history, so this also repairs one that somebody left behind.
    const back = await Promise.all([
      stage(helpers[0], "feed_a", false).catch(() => null),
      stage(helpers[1], "feed_b", false).catch(() => null),
    ]);
    show({ back: back.filter((h) => h !== null) });
  }
  show({ stage: "over" });
}
