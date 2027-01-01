// The last line of verify-claims.ts, and its exit code. A check GitHub's hourly limit kept from running is skipped, not failed.
export type Result = { ok: boolean; skip?: string; text: string };

export function summary(results: Result[], seconds: number, from: string): { line: string; code: number } {
  const skipped = results.filter((r) => r.skip),
    run = results.length - skipped.length,
    pass = results.filter((r) => r.ok).length;
  const why = skipped.length ? `, ${skipped.length} skipped (${skipped[0].skip})` : "";
  return { line: `${pass}/${run} PASS${why}, ${seconds.toFixed(1)} s. ${from}`, code: pass === run ? 0 : 1 };
}
