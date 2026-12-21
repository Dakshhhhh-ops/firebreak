"""Pack XLM and EURC from Reflector's external (CEX) feed into data/reference-cex.csv.gz.

    python fetch_reflector.py <raw_dir> 61308241 66115000 \\
        GCJ2RDQLOVNOYBD2LELEGEVIDZ3LRLPHGANVOFJZXTUQHKHVZX2LMRFB CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN
    python pack_reference.py <raw_dir> <out.csv.gz>

Columns: round timestamp, seconds to ledger close, XLM in USD, EURC in USD (14 decimals, empty = none).
"""
import datetime, glob, gzip, hashlib, json, os, sys

rows = {}
for path in glob.glob(os.path.join(sys.argv[1], "*.jsonl")):
    for line in open(path):
        ledger, close, ts, prices = json.loads(line)
        closed = int(datetime.datetime.fromisoformat(close.replace("Z", "+00:00")).timestamp())
        rows[ts] = f"{ts},{closed - ts},{prices.get('13', '')},{prices.get('15', '')}\n"
data = gzip.compress("".join(rows[t] for t in sorted(rows)).encode(), 9, mtime=0)
open(sys.argv[2], "wb").write(data)
print(hashlib.sha256(data).hexdigest(), len(rows), "rounds", len(data), "bytes")
