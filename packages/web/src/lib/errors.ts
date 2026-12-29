// Which contract reported an error, and what its number means there. Every contract counts its own errors, so a number alone says nothing: 10 is one thing at the policy engine and another at a token.
import { StrKey, type xdr } from "@stellar/stellar-sdk";
import { POLICY_ERROR } from "../../../sdk/src/firebreak";

export type Kind = "engine" | "lock" | "pool" | "token";
const NAMES: Record<Kind, Record<string, number>> = {
  engine: POLICY_ERROR,
  // contracts/firebreak-door/src/lib.rs
  lock: {
    NotInstalled: 1,
    OverCeiling: 2,
    FillAlone: 3,
    AlreadyClosed: 4,
    InvalidRule: 5,
    PoolFailed: 6,
    Unjudged: 7,
    NotCovered: 8,
  },
  // Blend's pool, and Stellar's own token contract. Only the errors that a visitor can meet here.
  pool: { InvalidHf: 1205, InvalidPoolStatus: 1206, InvalidUtilRate: 1207, MinCollateralNotMet: 1224 },
  token: { AccountMissing: 6, BalanceError: 10, TrustlineMissing: 13 },
};
const WORDS: Record<Kind, Record<number, string>> = {
  engine: {
    1: "The DAO has not written a policy for this asset.",
    2: "The policy is not valid.",
    3: "The evidence for an emergency isn't there.",
    4: "An incident is already open and the pool is already as strict as the policy asks.",
    5: "There is no open incident to close.",
    6: "The minimum waiting time after the freeze has not passed.",
    7: "The price has not been back to normal for long enough.",
    8: "The emergency stop or the pool refused the change.",
    9: "The emergency stop is not set up for this pool.",
    10: "This pool already has the most policies allowed.",
    11: "The pool's owners have already stopped it, so there is nothing to do.",
    12: "The contract can't judge the price right now. A feed or a second price didn't answer, is too old, or shows too little.",
    13: "Only the pool's owners can close this incident: the second price disagreed with the feed when it opened.",
    14: "Another asset of this pool still looks abnormal or can't be judged, so the pool stays stopped.",
  },
  lock: {
    1: "The lock is not in charge of this pool.",
    2: "The lock refused the loan: more than its ceiling would leave the pool within the hour.",
    3: "The lock refused: whoever takes over a debt from an auction can't borrow in the same request.",
    4: "The lock has already closed the pool.",
    5: "The lock's rule is not valid.",
    6: "The pool failed without giving the lock a reason.",
    7: "The lock refused: the price of one of the assets was not judged.",
    8: "The lock refused the loan: at the worst of the last prices the collateral doesn't cover the debt.",
  },
  pool: {
    1205: "Blend refused the loan: the collateral is worth too little.",
    1206: "Blend refused the loan: new borrowing is stopped.",
    1207: "Blend refused: too little would be left in the pool.",
    1224: "Blend refused the loan: the collateral is below the pool's minimum.",
  },
  token: {
    6: "The token refused: this account doesn't exist yet.",
    10: "The token refused: the balance is too low, or would leave the allowed range.",
    13: "The token refused: this account has not agreed to hold it yet.",
  },
};
const WHO: Record<Kind, string> = {
  engine: "the policy engine",
  lock: "the lock",
  pool: "the pool",
  token: "the token",
};

/** The contracts that a page works with. */
const kinds = new Map<string, Kind>();
/** Says what these contracts are, so that their errors can be told in their own words. */
export const know = (kind: Kind, ...ids: string[]) => {
  for (const id of ids) kinds.set(id, kind);
};
export const kindOf = (id: string | null) => (id === null ? undefined : kinds.get(id));

/** `by`: the contract that reported the error, or null if the network didn't say. */
export class Refused extends Error {
  readonly kind: Kind | undefined;
  constructor(
    readonly code: number,
    readonly by: string | null,
  ) {
    const kind = kindOf(by),
      from = kind
        ? WHO[kind]
        : by
          ? `the contract ${by.slice(0, 4)}…${by.slice(-4)}`
          : "a contract that the network didn't name";
    super((kind && WORDS[kind][code]) ?? `Unknown reason: error ${code} from ${from}.`);
    this.kind = kind;
  }
  get label() {
    const name = this.kind && Object.entries(NAMES[this.kind]).find(([, c]) => c === this.code)?.[0];
    return `${name ?? "Contract error"} (error ${this.code})`;
  }
}

/** The contract error that made a call fail, and the contract it began in. Null if the call failed for another reason. */
export function reported(events: xdr.DiagnosticEvent[]): { code: number; by: string | null } | null {
  let found: { code: number; by: string | null } | null = null,
    newer = "";
  // The newest error ended the call. On its way up every contract repeats it, so we follow it down to the first one.
  for (const { event } of events.toReversed()) {
    const {
        topics: [name, value],
        data,
      } = event.body.v0,
      topic = name?.type === "scvSymbol" ? String(name.sym) : "";
    // Something else happened before, so an older error is another one, which its caller had dealt with.
    if (event.type.name === "contract" || topic === "fn_call" || topic === "fn_return") {
      if (found) break;
      continue;
    }
    if (topic !== "error") continue;
    const code = value?.type === "scvError" && value.error.type === "sceContract" ? value.error.contractCode : null,
      says = JSON.stringify(data.toJson());
    if (code === null || (found && code !== found.code)) break;
    // The caller caught this one. It is the same error only if the caller then failed with it on purpose, as our lock does with the pool's.
    if (says.includes('"contract try_call failed"') && !newer.includes('"failing with contract error"')) break;
    found = { code, by: event.contractId ? StrKey.encodeContract(event.contractId.value) : null };
    if (!says.includes('"escalating error to VM trap')) newer = says;
  }
  return found;
}

/** What a dry run that failed says. */
export function explain({ error, events }: { error: string; events: xdr.DiagnosticEvent[] }): Error {
  const code = Number(/Error\(Contract, #(\d+)\)/.exec(error)?.[1]);
  if (!code) return new Error(error.split("\n")[0].slice(0, 200));
  const from = reported(events);
  return new Refused(code, from?.code === code ? from.by : null);
}
