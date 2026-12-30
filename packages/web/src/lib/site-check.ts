// The hourly site check of scripts/site-check.ts: a new visitor presses "Play it all for me" on the site online. One line of site-check.jsonl on the branch site-check per run.
/** `commit`: the commit the site said it was built from, null if it didn't say. `site`: its script file. `seconds`: from the press to the end. `answer`: to the verdict. */
export interface SiteCheck {
  at: string;
  commit: string | null;
  site: string;
  pass: boolean;
  seconds: number;
  answer: number | null;
  why: string;
  job: string | null;
}

/** Every line that parses, the newest last. A line half written is left out. */
export const checksOf = (text: string): SiteCheck[] =>
  text
    .split("\n")
    .flatMap((l) => {
      try {
        const c = JSON.parse(l) as SiteCheck;
        return typeof c?.at === "string" && typeof c.pass === "boolean" ? [c] : [];
      } catch {
        return [];
      }
    })
    .sort((a, b) => a.at.localeCompare(b.at));
