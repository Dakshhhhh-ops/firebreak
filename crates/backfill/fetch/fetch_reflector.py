"""Fetch every Reflector SDEX-feed set_price from the updater account via Horizon
and write the pool-asset columns to data/reflector-sdex-2026.csv.

Source: https://horizon.stellar.org/accounts/<UPDATER>/transactions (envelope_xdr),
decoded with stellar_sdk. Resumable: re-run continues from the last ledger written.
Usage: python fetch_reflector.py <out.csv> [start_ledger] [end_iso]
"""
import csv, json, os, sys, time, urllib.request
from stellar_sdk import xdr, scval, StrKey

UPDATER = "GC2M2UTZ57GSENZBTPMLPB6QSAL2USIPHMXSUCT2I3V24GYWF3EI6RFA"
FEED = "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M"
# Reflector asset indices of the YieldBlox pool reserves (from `assets()` on the feed;
# the pool's 8th reserve CCCRWH... is index 50, added after Feb, so it is absent early on).
COLS = [1, 7, 9, 11, 12, 13, 50]
H = "https://horizon.stellar.org"

def get(url):
    for i in range(8):
        try:
            return json.load(urllib.request.urlopen(url, timeout=60))
        except Exception as e:
            print("retry", i, e, file=sys.stderr); time.sleep(2 + 3 * i)
    raise SystemExit("horizon failed: " + url)

def main():
    out = sys.argv[1]
    start = int(sys.argv[2]) if len(sys.argv) > 2 else 60500000
    end_iso = sys.argv[3] if len(sys.argv) > 3 else "9999"
    last = start
    if os.path.exists(out):
        with open(out) as f:
            rows = list(csv.reader(f))
            if len(rows) > 1: last = int(rows[-1][0]) + 1
    new = not os.path.exists(out)
    f = open(out, "a", newline="")
    w = csv.writer(f)
    if new: w.writerow(["ledger", "timestamp_ms", "n_assets"] + ["p%d" % c for c in COLS])
    url = f"{H}/accounts/{UPDATER}/transactions?order=asc&limit=200&cursor={last << 32}"
    while True:
        d = get(url)
        recs = d["_embedded"]["records"]
        if not recs: break
        for r in recs:
            if r["created_at"] >= end_iso: f.close(); return
            if not r["successful"]: continue
            tx = xdr.TransactionEnvelope.from_xdr(r["envelope_xdr"]).v1.tx
            b = tx.operations[0].body
            if b.type.name != "INVOKE_HOST_FUNCTION": continue
            ic = b.invoke_host_function_op.host_function.invoke_contract
            if ic.contract_address.type.name != "SC_ADDRESS_TYPE_CONTRACT": continue
            if StrKey.encode_contract(ic.contract_address.contract_id.contract_id.hash) != FEED: continue
            if ic.function_name.sc_symbol.decode() != "set_price": continue
            prices = scval.to_native(ic.args[0]); ts = scval.to_native(ic.args[1])
            w.writerow([r["ledger"], ts, len(prices)] + [prices[c] if c < len(prices) else "" for c in COLS])
        f.flush()
        print(recs[-1]["ledger"], recs[-1]["created_at"], file=sys.stderr)
        url = d["_links"]["next"]["href"]
    f.close()

main()
