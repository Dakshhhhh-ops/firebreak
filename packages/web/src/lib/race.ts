import raceJson from "../generated/race.json";

/** eval/race.json, reduced by scripts/race-counts.mjs. */
export interface Race {
  first_ts: number;
  last_ts: number;
  setups: { id: string; rounds: number; attacker_won: number; triggers: number; attacks: number }[];
  sent: number;
  sent_in_first_ledger: number;
  void_rounds: number;
  february: {
    rounds: number;
    paid_with_check_only: number;
    paid_with_firebreak: number;
    stopped_before_second: number;
    lead_s: [number, number] | null;
  } | null;
}
export const race = raceJson as unknown as Race | null;

const single = race?.setups.filter((s) => s.triggers === 1 && s.attacks === 1) ?? [];
const sum = (k: "rounds" | "attacker_won") => single.reduce((n, s) => n + s[k], 0);
/** "the attacker won X of Y races", for one trigger against one attack. */
export const oneOnOne = single.length ? `the attacker won ${sum("attacker_won")} of ${sum("rounds")} races` : null;
