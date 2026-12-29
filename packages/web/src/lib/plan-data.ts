// What the page "Plan a pool" knows without calculating: its price files, and the settings file for scripts/pool-test.ts.
import type { Kind, Series, Setup } from "./plan";
import { L_FACTOR, MAX_AGE, MIN_HISTORY } from "./plan";

/** packPlan() in scripts/build-data.mjs writes it. */
export interface PlanAsset {
  name: string;
  issuer: string | null;
  token: string;
  last_price: number;
  file: string;
  bytes: number;
}
interface Count {
  loans: number;
  refused: number;
}
export interface PlanData {
  thorough: boolean;
  action: boolean;
  big: { histories: number; loans: { size: number; all: Count; here: Count }[] };
  days: number;
  rounds: { file: string; bytes: number };
  assets: PlanAsset[];
  others: Record<"silent" | "jumps", string[]>;
}

/** Reads two files of packPlan(): the rounds, and one asset's prices in them. */
export function series(rounds: string, prices: string): Series {
  let round = 0,
    price = 0n;
  const out: Series = { ts: [], closed: [], price: [] };
  for (const line of rounds.split("\n")) {
    const [step, lag] = line.split(" ").map(Number);
    out.ts.push((round += step) * 300);
    out.closed.push(round * 300 + lag);
  }
  for (const line of prices.split("\n")) out.price.push(line === "" ? null : (price += BigInt(line)));
  if (out.price.length !== out.ts.length)
    throw new Error("the price file and the file of the rounds don't fit together");
  return out;
}

/** The feed that our recorded prices are from. It counts in USDC. */
const FEED = "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M";
export const USDC = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
/** The rates are those of the sample file, examples/pool-test/one-source.json. */
const RATES = {
  util: 8_000_000,
  max_util: 9_000_000,
  r_base: 300_000,
  r_one: 400_000,
  r_two: 1_200_000,
  r_three: 50_000_000,
  reactivity: 20,
  supply_cap: "1000000000000000000",
  enabled: true,
};
/** Read from the token contracts on the main network, 28 December 2026. All others have 7. */
const DECIMALS: Record<string, number> = { SolvBTC: 8 };
const LENT_USD = 200_000,
  CEILING_USD = 10_000;

/** The settings file of scripts/pool-test.ts. `<...>` has to be filled in before the real pool opens, not for the test. */
export function settingsFile(s: Setup, coll: PlanAsset, debt: PlanAsset | null) {
  const lock = s.kind.startsWith("lock"),
    seconds = s.kind === "lock" ? 1 : 2,
    price = (n: number) => Number(n.toPrecision(6));
  const tokens = (usd: number, of: number) => Math.max(1, Math.round(usd / of));
  const loan = debt ?? { name: "USDC", token: USDC, last_price: 1 };
  const asset = ({ name, token, last_price }: Pick<PlanAsset, "name" | "token" | "last_price">, c_factor: number) => ({
    symbol: name,
    token,
    second_prices: Array.from({ length: seconds }, (_, i) => ({
      source: { Sep40: [`<price source ${i + 2} for ${name}>`, { Stellar: token }] },
      max_age: 1800,
    })),
    price_rule: { band_bps: Math.round((lock ? s.limit : 7.5) * 100), require_ref: false, min_history: MIN_HISTORY },
    hourly_ceiling: tokens(CEILING_USD, last_price),
    reserve: {
      decimals: DECIMALS[name] ?? 7,
      c_factor: Math.round(c_factor * 100_000),
      l_factor: L_FACTOR * 100_000,
      ...RATES,
    },
  });
  const feed: Record<Kind, object> = {
    one: { kind: "one source", max_age: null, max_jump_percent: 0 },
    jump: { kind: "one source", max_age: MAX_AGE.jump, max_jump_percent: s.limit },
    three: { kind: "majority of three", max_age: MAX_AGE.three, max_gap_percent: s.limit },
    lock: { kind: "one source", max_age: null, max_jump_percent: 0 },
    lock2: { kind: "one source", max_age: null, max_jump_percent: 0 },
  };
  return {
    owner: "<your account>",
    pool_factory: "CACUXRNBUFV7BFPKUDLVJFQI6H7EHHNSJPOFJSCWJCYUUYMORM6C63AL",
    pool: {
      name: `${coll.name} and ${loan.name}`,
      oracle: FEED,
      backstop_take_rate: 2_000_000,
      max_positions: 6,
      min_collateral: "500000000000000",
    },
    insurance: {
      fund: "CCS4AZ5ORM6VLLPJTJUFRNXWBMHOO3L5WHHRPL2ZMILE35ZDMQFHOQMJ",
      from: "<the account that pays the insurance>",
      tokens: 500,
    },
    assets: [asset(coll, s.c_factor), asset(loan, 0)],
    test: {
      code: "blend-v2",
      collateral: coll.name,
      loan: loan.name,
      prices: { [coll.name]: price(coll.last_price), [loan.name]: price(loan.last_price) },
      deposits: tokens(LENT_USD, loan.last_price),
      feed: feed[s.kind],
      ...(s.kind.startsWith("lock") && { limits: { with_lock: true } }),
    },
  };
}
