/** Counts for the watch-only log of one pool (line types: crates/watcher/src/pool.rs). Rounds judged live and rounds fetched later stay apart. Null without rounds. */
export function reducePoolLog(log) {
  const s = { pool: null, first_live_ts: null, live: 0, live_stops: 0, backfilled: 0, backfilled_stops: 0, missing_rounds: 0 };
  // Without the final newline the last line is half written.
  for (const line of log.slice(0, log.lastIndexOf("\n") + 1).split("\n").filter(Boolean)) {
    const r = JSON.parse(line);
    if (r.type === "watch") s.pool = r.config.pool;
    if (r.type === "gap") s.missing_rounds += r.missing_rounds;
    if (r.type !== "round") continue;
    const kind = r.backfilled ? "backfilled" : "live";
    s[kind]++;
    s[`${kind}_stops`] += Object.values(r.reserves).filter((x) => x.would === "freeze").length;
    if (!r.backfilled) s.first_live_ts ??= r.closed_at;
  }
  return s.live + s.backfilled ? s : null;
}
