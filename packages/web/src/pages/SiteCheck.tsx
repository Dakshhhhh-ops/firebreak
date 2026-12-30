// One line on the start page, read live from the branch site-check: when a new visitor last played it all on this site, and how many of those checks passed.
import { useEffect, useState } from "react";
import { duration } from "../lib/format";
import { REPO } from "../lib/numbers";
import { checksOf, type SiteCheck } from "../lib/site-check";

const URL = "https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/site-check/site-check.jsonl";

export function SiteCheckLine() {
  const [c, setC] = useState<SiteCheck[] | null>(null);
  // Without an answer there is no line: then we know nothing.
  useEffect(() => {
    fetch(URL, { signal: AbortSignal.timeout(8000) })
      .then((r) => (r.ok ? r.text() : null))
      .then(
        (t) => t !== null && setC(checksOf(t)),
        () => {},
      );
  }, []);
  return c && <LastSiteCheck checks={c} now={Date.now()} />;
}

export function LastSiteCheck({ checks, now }: { checks: SiteCheck[]; now: number }) {
  const last = checks.at(-1);
  if (!last) return null;
  const passed = checks.filter((c) => c.pass).length,
    ago = duration(Math.max(0, (now - Date.parse(last.at)) / 1000));
  return (
    <p className="muted site-check">
      Last site check {ago} ago: {passed} of {checks.length} passed.{" "}
      {last.pass
        ? `A new visitor pressed "Play it all": $0 stolen, both honest loans lent, in ${last.seconds} s.`
        : `That last one failed: ${last.why || "no reason recorded"}.`}{" "}
      <a href={`${REPO}/blob/site-check/site-check.jsonl`}>Every check</a>
    </p>
  );
}
