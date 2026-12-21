"""Pack the raw fetch into the two committed files and print their sha256 sums.

    python pack.py <raw_dir> <data_dir>

Columns: ledger, seconds from round timestamp to ledger close, round timestamp, then one price per
asset index (assets.json). Empty = the feed stored nothing. `=` = same price as this asset's last one.
Rounds before 21 Feb 2026 00:00 UTC go to calibration.csv.gz, the rest to holdout.csv.gz.
"""
import datetime, glob, gzip, hashlib, json, os, sys

SPLIT, ASSETS = 1771632000, 52
raw, out = sys.argv[1], sys.argv[2]
rows = {}
for path in glob.glob(os.path.join(raw, "*.jsonl")):
    for line in open(path):
        ledger, close, ts, prices = json.loads(line)
        assert max(map(int, prices), default=0) < ASSETS
        rows.setdefault(ts, (ledger, close, ts, prices))  # keep the first write of a round
        if rows[ts][0] > ledger:
            rows[ts] = (ledger, close, ts, prices)

for name, keep in ("calibration", lambda t: t < SPLIT), ("holdout", lambda t: t >= SPLIT):
    prev, lines = {}, []
    for ts in filter(keep, sorted(rows)):
        ledger, close, _, prices = rows[ts]
        closed = int(datetime.datetime.fromisoformat(close.replace("Z", "+00:00")).timestamp())
        cells = [prices.get(str(i)) for i in range(ASSETS)]
        lines.append(",".join(map(str, [ledger, closed - ts, ts])) + ","
                     + ",".join("" if p is None else "=" if prev.get(i) == p else str(p) for i, p in enumerate(cells)))
        prev.update({i: p for i, p in enumerate(cells) if p is not None})
    path = os.path.join(out, name + ".csv.gz")
    data = gzip.compress(("\n".join(lines) + "\n").encode(), 9, mtime=0)
    open(path, "wb").write(data)
    print(hashlib.sha256(data).hexdigest(), "", name + ".csv.gz", len(lines), "rounds", len(data), "bytes", file=sys.stderr)
