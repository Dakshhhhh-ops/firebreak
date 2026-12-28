// What the page runs, and where it comes from. settings.test.ts compares every number here with the records in the repository.
import type { Settings } from "./world.ts";

/** The deployed contract files. `net` and the hash are where the page fetches them; `file` is our copy, for when the network doesn't answer. */
export const CONTRACTS = {
  lock: { name: "The lock", sha256: "3e0ff529015fca53573815474d3d32b165a6ea1f4dc243ae728419adb7429926", id: "CCANNQ2T2MVGUECRWHTW5DVNBUA3MQVW27JS74OMSSHKXWIW2HIWQR6B", file: "packages/web/public/contracts/lock.wasm" },
  engine: { name: "The policy engine, which judges prices for the lock", sha256: "52e56b1268d4677697d0d3d15fedf25517358d7c953ed31d5003216508642ec5", id: "CD2F5TFR4XXEZZVSPHRZ2FTGM2MMCRDMHRGTG5G4GI5TZGZZDTVYRHD7", file: "deployments/wasm/firebreak_policy.wasm" },
  pool: { name: "Blend's lending pool, by Blend's team", sha256: "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e", id: "CA3NYN5TGZG2BRNWDPTHDHAGCQXR6TANTYUFSDZJYXVYZ5NIXEKTMPXR", file: "vendor/blend-v2/pool.wasm" },
} as const;
export type ContractName = keyof typeof CONTRACTS;

/** As the owner of our test pool has set them on the test network: deployments/testnet-worst-price.json. */
export const SETTINGS: Settings = {
  records: 19, min_history: 18, max_dev_bps: 750, max_age: 600, ref_max_dev_bps: 690, require_ref: true, level: 2, min_hold_ledgers: 360, normal_rounds: 6, band_bps: 750,
  max_gap_bps: 100, cap: { collateral: "50000000000", loan: "200000000000" },
};
