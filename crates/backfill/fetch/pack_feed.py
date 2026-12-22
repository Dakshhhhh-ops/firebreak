"""Pack some assets of one raw fetch into a file `load()` reads, and print its sha256.

    python fetch_reflector.py <raw_dir> <first_ledger> <last_ledger> <updater> <feed>
    python pack_feed.py <raw_dir> <out.csv.gz> <column>[,<column>...] [<raw_fx_dir>]

A column is an asset index of the feed, or index:fx. Etherfuse's feed is sent CETES in pesos and
TESOURO in reais, and stores them times the newest dollar price Reflector's currency feed has
on-chain at that moment. index:fx repeats that: fx is the currency's index in <raw_fx_dir>.

Output: ledger, seconds from round timestamp to ledger close, round timestamp, then one price per
column (empty = the feed stored nothing). Used for the Etherfuse example, eval/etherfuse-example.md.
"""
import bisect, datetime, glob, gzip, hashlib, json, os, sys


def read(folder):
    rows = {}
    for path in glob.glob(os.path.join(folder, "*.jsonl")):
        for line in open(path):
            ledger, close, ts, prices = json.loads(line)
            if ts not in rows or rows[ts][0] > ledger:  # keep the first write of a round
                rows[ts] = (ledger, close, ts, prices)
    return [rows[ts] for ts in sorted(rows)]


columns = [c.split(":") for c in sys.argv[3].split(",")]
fx = {}
for c in columns:
    if len(c) == 2:
        fx[c[1]] = [(r[0], r[3][c[1]]) for r in read(sys.argv[4]) if c[1] in r[3]]
lines = []
for ledger, close, ts, prices in read(sys.argv[1]):
    closed = int(datetime.datetime.fromisoformat(close.replace("Z", "+00:00")).timestamp())
    cells = []
    for index, *currency in columns:
        p = prices.get(index, "")
        if p and currency:
            rounds = fx[currency[0]]
            p = p * rounds[bisect.bisect_left(rounds, (ledger, 0)) - 1][1] // 10**14
        cells.append(p)
    lines.append(",".join(map(str, [ledger, closed - ts, ts] + cells)))
data = gzip.compress(("\n".join(lines) + "\n").encode(), 9, mtime=0)
open(sys.argv[2], "wb").write(data)
print(hashlib.sha256(data).hexdigest(), "*" + os.path.basename(sys.argv[2]), len(lines), "rounds", len(data), "bytes")
