// The deployed policy engine, which judges prices for the lock, on the stand-in network of "Run our tests". It gets the frozen numbers of eval/thresholds.json and the prices of a case.
import {
  address,
  bool,
  field,
  Host,
  HostError,
  i128v,
  int,
  struct,
  sym,
  u32v,
  u64v,
  type V,
  vec,
  VOID,
} from "../lab/host.ts";
import type { Round } from "./decide.ts";
import type { Answer, Policy } from "./famous.ts";

const OWNER = "0owner",
  ENGINE = "1engine",
  FEED = "1feed",
  POOL = "1pool",
  ASSET = "1asset";

export interface Question {
  engine: WebAssembly.Module;
  policy: Policy;
  asks: { at: number; rounds: Round[] }[];
}
export function byContract({ engine, policy: p, asks }: Question): Answer[] {
  const h = new Host();
  let rounds: V = VOID;
  h.add(FEED, (_, fn) => {
    if (fn === "resolution") return u32v(p.resolution);
    if (fn === "prices") return rounds;
    throw new HostError(0, 1);
  });
  h.add(ENGINE, engine);
  h.create([OWNER], ENGINE, address(OWNER), address(OWNER));
  h.run(
    [OWNER],
    ENGINE,
    "set_policy",
    address(POOL),
    address(ASSET),
    struct({
      feed: address(FEED),
      feed_asset: vec(sym("Stellar"), address(ASSET)),
      records: u32v(p.records),
      min_history: u32v(p.min_history),
      max_dev_bps: u32v(p.max_dev_bps),
      max_age: u64v(p.max_age),
      refs: vec(),
      ref_max_dev_bps: u32v(p.ref_max_dev_bps),
      require_ref: bool(p.require_ref),
      level: u32v(2),
      min_hold_ledgers: u32v(p.min_hold_ledgers),
      normal_rounds: u32v(p.normal_rounds),
      band_bps: u32v(p.band_bps),
    }),
  );
  return asks.map((a) => {
    h.time = a.at;
    rounds = vec(...a.rounds.map((r) => struct({ price: i128v(r.price), timestamp: u64v(r.ts) })));
    const v = h.run([], ENGINE, "check", address(POOL), address(ASSET));
    return { refused: int(field(v, "reason")) !== 0n, dev_bps: Number(int(field(v, "dev_bps"))) };
  });
}
