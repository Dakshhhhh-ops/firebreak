/** eval/race.json is 200 KB: keep only the counts. Pilot rounds never count (rules: docs/RACE.md). `february` stays null until all its rounds are in. */
export const FEBRUARY_ROUNDS = 20;
export function countRace(report) {
  if (!report) return null;
  const race = report.race.filter((r) => !r.pilot), feb = report.february.filter((r) => !r.pilot);
  if (!race.length) return null;
  const setups = Object.keys(race[0].results).map((id) => {
    const rounds = race.map((r) => r.results[id]);
    return { id, rounds: rounds.length, attacker_won: rounds.filter((r) => r.winner === "attacker").length, triggers: Math.max(...rounds.map((r) => r.triggers.length)), attacks: Math.max(...rounds.map((r) => r.attacks.length)) };
  });
  const landed = race.flatMap((r) => Object.values(r.results).flatMap((x) => [...x.attacks, ...x.triggers].map((t) => t.ledger - r.price.ledger)));
  return {
    first_ts: race[0].price.closed_at, last_ts: race.at(-1).price.closed_at, setups,
    sent: landed.length, sent_in_first_ledger: landed.filter((n) => n === 1).length,
    void_rounds: report.void.filter((v) => !v.pilot).length,
    february: feb.length < FEBRUARY_ROUNDS ? null : february(feb),
  };
}

function february(rounds) {
  const paid = (key) => rounds.filter((r) => r[key].some((t) => t.ok)).length;
  // Seconds from the stop to the second bad price, the first one the pool's own check accepts.
  const lead = rounds.filter((r) => r.trigger?.ok && r.trigger.ledger < r.second.ledger).map((r) => r.second.closed_at - r.trigger.closed_at);
  return { rounds: rounds.length, paid_with_check_only: paid("open"), paid_with_firebreak: paid("guarded"), stopped_before_second: lead.length, lead_s: lead.length ? [Math.min(...lead), Math.max(...lead)] : null };
}
