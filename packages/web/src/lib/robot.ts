// What the robot of scripts/newcomer.ts has found when it attacked the test pools on this site.
/** One visit. `open` and `locked`: its loans at the pool without a lock and at the one with ours. `why`: what the page or the network said. */
export interface RobotRun { at: string; ok: boolean; why: string; seconds: number; open: string | null; locked: string | null; site: string; job: string | null }
/** summary.json on the branch newcomer. `newest`: the last three, the newest first. */
export interface Checked { runs: number; passed: number; newest: RobotRun[]; last_passed: RobotRun | null }

/** Milliseconds. An older check says nothing about the site as it is now. */
const OLD = 6 * 3_600_000;
export type News = { state: "passed" | "failed" | "three failed" | "old"; ago: number; passed: RobotRun | null };
/** The state of the newest check. A failed one is never hidden behind an older one that passed. */
export function news({ newest, last_passed: passed }: Checked, now: number): News | null {
  if (!newest.length) return null;
  const ago = Math.max(0, (now - Date.parse(newest[0].at)) / 1000);
  return { state: ago * 1000 > OLD ? "old" : newest[0].ok ? "passed" : newest.length > 2 && newest.every((r) => !r.ok) ? "three failed" : "failed", ago, passed };
}
