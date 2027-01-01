// The lock, from the signed transactions and their results alone. In the records it is called `door`, after its contract.
import { Address, RequestType, onChainError, scValToNative, xdr, type Sent } from "../../packages/sdk/src/index.ts";
import { BLEND_REFUSES, WHY, answerOf, cents, paidOut, type DoorRecord } from "../door-lib.ts";
import { creationOf, type ContractEntry, type TxEntry } from "../lib.ts";
import { NOT_COVERED, gotOf } from "../worst-price-log.ts";
import {
  calls,
  headline,
  liquidation,
  outcomeOf,
  pairs,
  raised,
  returned,
  saved,
  signed,
  worst,
  worstAttack,
  type Ask,
} from "./record.ts";
import { attempt, report } from "./report.ts";

type Pair = (typeof pairs)[number];
type Story = NonNullable<DoorRecord["story"]>;

/** What the two test feeds of a pool are created with. */
export const feedOf = (deployer: string) => [deployer, ["Other", "USD"], 14, 300];
/** Whether these contracts were made by their recorded transactions, from the recorded code, with these arguments. */
export async function checkCreation(
  where: string,
  contracts: Record<string, ContractEntry>,
  wanted: Record<string, unknown[]>,
): Promise<void> {
  for (const [name, want] of Object.entries(wanted))
    await attempt(`${where}.${name} was created from this code, with the right owner`, async () => {
      const { id, tx, wasm_sha256 } = contracts[name],
        made = creationOf(saved(tx).envelopeXdr);
      return made?.id === id && made.wasm === wasm_sha256 && JSON.stringify(made.args) === JSON.stringify(want)
        ? null
        : `it was made as ${JSON.stringify(made)}`;
    });
}

/** What a transaction came to, in the record's words, and the dollars it paid out. `returned` checks the transfers too. */
function resultOf(t: TxEntry, record: Parameters<typeof paidOut>[0]) {
  const value = t.ok ? returned(t.hash) : undefined;
  return {
    value,
    answer: answerOf({ ok: t.ok, value, raw: saved(t.hash) } as Sent),
    paid: () => (t.ok ? paidOut(record, saved(t.hash).resultMetaXdr, signed(t).args![0] as string) : 0),
  };
}
export async function checkAnswers(
  where: string,
  steps: Pick<Story["steps"][number], "tx" | "answer" | "refused" | "usd">[],
  record: Parameters<typeof paidOut>[0],
): Promise<void> {
  await attempt(`${where} story: every answer and every dollar paid out follows from the results`, async () => {
    for (const s of steps) {
      const { value, answer, paid } = resultOf(s.tx, record);
      if (answer !== s.answer) return `${s.tx.hash} came to ${answer}, the record says ${s.answer}`;
      if (s.refused && (s.refused.asset !== (value as string[])[1] || s.refused.why !== WHY[(value as number[])[2]]))
        return `${s.tx.hash} was refused for ${value}`;
      if (s.usd !== undefined && paid() !== s.usd) return `${s.tx.hash} paid out ${paid()}, the record says ${s.usd}`;
    }
    return null;
  });
}

export async function checkPairs(): Promise<void> {
  if (pairs.length === 2)
    report(
      pairs[0].r.contracts.door.wasm_sha256 === pairs[1].r.contracts.door.wasm_sha256,
      "both pairs of pools have the same door code",
    );
  for (const pair of pairs) {
    const { where, r } = pair,
      { dao, deployer } = r.accounts,
      feed = feedOf(deployer);
    await checkCreation(where, r.contracts, {
      feed_a: feed,
      feed_b: feed,
      engine: [dao, dao],
      door: [dao, r.contracts.door_pool.id, r.contracts.engine.id],
    });
    if (r.pair) await checkSameRequest(pair, r.pair);
    if (!r.story) continue;
    await checkNoStop(where, r.story);
    await checkAnswers(where, r.story.steps, r);
    await checkFebruary(pair, r.story);
    await checkLoss(pair, r.story);
    await checkLiquidation(pair, r.story);
  }
}

async function checkSameRequest(
  { where, r }: Pair,
  { price, open, straight, door }: NonNullable<DoorRecord["pair"]>,
): Promise<void> {
  await attempt(
    `${where} pair: after one false price the same request for 150 XLM was paid at the pool without the door, and refused straight at the other pool and by the door`,
    async () => {
      const id = (n: string) => r.contracts[n].id,
        set = signed(price);
      if (set.on !== id("feed_a") || set.call !== "stage" || set.args![0] !== true)
        return `${price.hash} is no false price`;
      for (const [t, on, wanted, usd] of [
        [open, "open_pool", "Done", cents(150 * r.prices.normal)],
        [straight, "door_pool", BLEND_REFUSES, 0],
        [door, "door", "Refused: Abnormal", 0],
      ] as const) {
        const c = signed(t),
          [ask, ...more] = c.args![3] as Ask[];
        if (
          c.on !== id(on) ||
          c.call !== "submit" ||
          more.length ||
          ask.address !== id("collateral") ||
          ask.amount !== 1_500_000_000n ||
          ask.request_type !== RequestType.WithdrawCollateral ||
          t.ledger < price.ledger
        )
          return `${t.hash} is not that request at ${on}`;
        const { answer, paid } = resultOf(t, r),
          out = paid();
        if (answer !== wanted || out !== usd) return `${t.hash} came to ${answer} and paid ${out}`;
      }
      return null;
    },
  );
}

async function checkNoStop(where: string, { steps, setup }: Story): Promise<void> {
  await attempt(`${where} story: no bot, no trigger and no freeze`, async () => {
    const stops = [...steps.map((s) => s.tx), ...setup].filter((t) =>
      ["trigger", "set_status", "update_status"].includes(signed(t).call),
    );
    return stops.length || steps.some((s) => s.pool_status !== "1 Active")
      ? `${stops.map((t) => t.hash)} or a status that is not Active`
      : null;
  });
}

async function checkFebruary({ where, r }: Pair, { steps }: Story): Promise<void> {
  await attempt(
    `${where} story: after one bad price, February's loans were asked for in order in three places, and only the pool without the door paid`,
    async () => {
      const id = (n: string) => r.contracts[n].id,
        bad = steps.findIndex((s) => /^One bad price/.test(s.step)),
        loans = steps.filter((s) => s.loan !== undefined);
      const places = [
        ["open_pool", "Done"],
        ["door_pool", BLEND_REFUSES],
        ["door", "Refused: Abnormal"],
      ];
      if (bad < 0 || signed(steps[bad].tx).args![0] !== true || loans.length !== 9)
        return `${loans.length} loans, bad price at step ${bad + 1}`;
      for (const [i, s] of loans.entries()) {
        const [on, answer] = places[Math.floor(i / 3)],
          c = signed(s.tx);
        const right =
          s.loan === i % 3 && steps.indexOf(s) > bad && c.on === id(on) && asksForLoan(c, r.loans[i % 3], id);
        if (!right || s.answer !== answer)
          return `${s.tx.hash} is not loan ${(i % 3) + 1} at ${on} with the answer ${answer}`;
      }
      return null;
    },
  );
}
/** Whether a call asks for this loan and for nothing else. */
export function asksForLoan(
  { call, args }: ReturnType<typeof signed>,
  loan: { token: string; amount: string },
  id: (name: string) => string,
): boolean {
  if (call !== "submit") return false;
  const [ask, ...more] = args![3] as Ask[];
  return (
    !more.length &&
    ask.address === id(loan.token) &&
    String(ask.amount) === loan.amount &&
    ask.request_type === RequestType.Borrow
  );
}

async function checkLoss({ where, r }: Pair, { steps }: Story): Promise<void> {
  await attempt(
    `${where} story: it shows the limit, a loan that got past the door and the ceiling that stopped the next one`,
    async () => {
      const at = steps.findIndex((s) => s.step.startsWith("A LOSS")),
        door = r.contracts.door.id;
      if (at < 0) return "it is not in the record";
      const [loss, next] = steps.slice(at, at + 2),
        both = [loss, next].map((s) => signed(s.tx));
      const same = both.every((c) => c.on === door && String((c.args![3] as Ask[])[0].amount) === r.loans[2].amount);
      return same && loss.answer === "Done" && loss.usd! > 9_000 && next.answer === "contract #2"
        ? null
        : "the two steps are missing or came out differently";
    },
  );
}

async function checkLiquidation({ where, r }: Pair, { steps }: Story): Promise<void> {
  await attempt(
    `${where} story: at a price that was too low, a borrower ended a liquidation through the door, and the door still refused a loan`,
    async () => {
      const id = (n: string) => r.contracts[n].id,
        at = steps.findIndex((s) => s.tx.call === "new_auction");
      if (at < 1) return "it is not in the record";
      const [price, start, end, ask] = steps
        .slice(at - 1, at + 3)
        .map((s) => ({ ...signed(s.tx), ...s.tx, answer: s.answer }));
      const atFeed = calls().filter((c) => c.on === id("feed_a"));
      const staging = atFeed.find((c) => c.call === "allow_staging" && c.t.ledger <= price.ledger)!.args![0] as {
        normal: bigint;
        bad: bigint;
      }[];
      const restored = atFeed.findLast((c) => c.call === "stage" && c.t.ledger > price.ledger)!;
      const user = start.args![1],
        types = (c: typeof end) => (c.args![3] as Ask[]).map((q) => q.request_type).join();
      if (
        price.on !== id("feed_a") ||
        price.call !== "stage" ||
        price.args![0] !== true ||
        staging[0].bad >= staging[0].normal
      )
        return `${price.hash} is not a price that is too low`;
      if (start.on !== id("door_pool") || !start.ok || start.args![0] !== 0)
        return `${start.hash} started no liquidation`;
      if (
        [end, ask].some((c) => c.on !== id("door") || c.call !== "submit" || c.args![0] !== user) ||
        restored.t.ledger < ask.ledger
      )
        return "the two requests are not from this borrower through the door at the same price";
      const ended = outcomeOf(end.hash).events.some(
        (e) =>
          Address.contract(Buffer.from(e.contractId!.value)).toString() === id("door_pool") &&
          topicsOf(e) === `delete_auction,0,${user}`,
      );
      return types(end) === "2,9" &&
        end.answer === "Done" &&
        ended &&
        types(ask) === "4" &&
        ask.answer === "Refused: Abnormal"
        ? null
        : `${end.hash} did not end the liquidation, or ${ask.hash} was not refused`;
    },
  );
}
const topicsOf = ({ body }: xdr.ContractEvent) =>
  (body as unknown as { v0: { topics: xdr.ScVal[] } }).v0.topics.map((t) => scValToNative(t)).join();

/** The lock with the worst-price rule, from two requests: once in its story, and once in the round of the first page. */
export async function checkWorstPrice(): Promise<void> {
  if (!worst) return;
  const [loan] = worst.loans,
    id = (n: string) => worst!.contracts[n].id;
  const rounds: [string, TxEntry[]][] = [
    ["story", worstAttack.map((s) => s.tx)],
    ...(headline ? [["headline", [headline.paid, headline.refused]] as [string, TxEntry[]]] : []),
  ];
  for (const [where, pair] of rounds)
    await attempt(
      `worst ${where}: in one ledger, with every price source false, the same request for ${Number(loan.amount) / 1e7} XLM was paid by the lock before and failed at the new one with error 8, NotCovered`,
      async () => {
        const [paid, failed] = pair.map((tx) => ({ tx, raw: saved(tx.hash), ...signed(tx) }));
        const wanted = JSON.stringify([[id("token_xlm"), loan.amount, RequestType.Borrow]]),
          asks = (c: typeof paid) =>
            JSON.stringify((c.args![3] as Ask[]).map((r) => [r.address, String(r.amount), r.request_type]));
        if ([paid, failed].some((c) => c.call !== "submit" || asks(c) !== wanted))
          return `the requests are ${asks(paid)} and ${asks(failed)}`;
        if (paid.on !== id("present_lock") || failed.on !== id("new_lock") || paid.tx.ledger !== failed.tx.ledger)
          return "not the two locks in one ledger";
        const got = gotOf(worst!, { ok: paid.tx.ok, raw: paid.raw } as Sent, String(paid.args![0])).xlm,
          error = onChainError(failed.raw.diagnosticEventsXdr);
        returned(paid.tx.hash); // its result holds a hash of the transfers
        return String(got) === loan.amount && !failed.tx.ok && error === NOT_COVERED
          ? null
          : `it paid ${got}, the other one came to ${error}`;
      },
    );
  if (headline)
    await attempt(
      "worst headline: both locks had been set to 18 earlier prices, both feeds had turned false, and the refused wallet then got its covered loan",
      async () => {
        const h = headline!,
          honest = signed(h.honest),
          wallet = String(honest.args![0]);
        if (
          raised.length !== 4 ||
          raised.some(
            ([, t]) =>
              !JSON.stringify(signed(t).args, (_k, v) => (typeof v === "bigint" ? String(v) : v)).includes(
                '"min_history":18',
              ) || t.ledger >= h.feed_a.ledger,
          )
        )
          return "the four settings were not 18 before this round";
        for (const f of ["feed_a", "feed_b"] as const) {
          const c = signed(h[f]);
          if (c.on !== id(f) || c.call !== "stage" || c.args![0] !== true || h[f].ledger >= h.paid.ledger)
            return `${f} did not turn false before the two requests`;
        }
        const got = gotOf(worst!, { ok: h.honest.ok, raw: saved(h.honest.hash) } as Sent, wallet).xlm;
        returned(h.honest.hash);
        return honest.on === id("new_lock") &&
          wallet === String(signed(h.refused).args![0]) &&
          h.honest.ledger > h.refused.ledger &&
          String(got) === worst!.small_loan
          ? null
          : `the honest loan brought ${got}`;
      },
    );
  if (liquidation)
    await attempt(
      "v3 liquidation: a liquidator who keeps the debt fills a whole auction through lock v3: let through in an honest crash, Refused: Abnormal at a pushed price",
      async () => {
        const r = liquidation!,
          fill = (t: TxEntry, wallet: string, borrower: string) => {
            const c = signed(t),
              asks = JSON.stringify((c.args![3] as Ask[]).map((q) => [q.address, String(q.amount), q.request_type]));
            return (
              c.on === r.contracts.lock &&
              c.call === "submit" &&
              c.args![0] === wallet &&
              asks === JSON.stringify([[borrower, "100", 6]]) &&
              t.ok
            );
          };
        const [done, no] = [returned(r.passed!.tx.hash), returned(r.refused!.tx.hash)] as unknown[][];
        if (
          !fill(r.passed!.tx, r.wallets.liquidator_crash, r.wallets.borrower_crash) ||
          !fill(r.refused!.tx, r.wallets.liquidator_pushed, r.wallets.borrower_pushed)
        )
          return "not the two fills";
        return done[0] === "Done" &&
          no[0] === "Refused" &&
          no[1] === r.contracts.collateral &&
          WHY[Number(no[2])] === "Abnormal"
          ? null
          : `they came to ${JSON.stringify([done, no], (_k, v) => (typeof v === "bigint" ? String(v) : v))}`;
      },
    );
  console.log(
    "     the 8 is read from our saved copy of what the network answered (deployments/evidence), because the network forgets it after 7 days. That the transaction failed stays on the ledger",
  );
}
