"""Fetch every set_price on a Reflector feed from Horizon, all assets. Stellar-DEX feed by default.

Source: https://horizon.stellar.org/accounts/<UPDATER>/transactions (envelope_xdr).
One JSONL file per 50,000-ledger chunk: [ledger, close_iso, round_ts, {index: raw price}].
A price of 0, or an unset mask bit, means the feed stored nothing for that asset in that
round; both are written as "absent". Resumable: finished chunks are skipped.

    pip install stellar-sdk
    python fetch_reflector.py <raw_dir> <first_ledger> <last_ledger> [updater feed]

Horizon keeps about one year of history, so the earliest rounds disappear over time.
"""
import gzip, json, os, sys, time, urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from stellar_sdk import StrKey, scval, xdr

UPDATER = "GC2M2UTZ57GSENZBTPMLPB6QSAL2USIPHMXSUCT2I3V24GYWF3EI6RFA"
FEED = "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M"
H = "https://horizon.stellar.org"
STEP = 50_000


def get(url):
    for i in range(10):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "reflector-backfill", "Accept-Encoding": "gzip"})
            body = urllib.request.urlopen(req, timeout=90).read()
            return json.loads(gzip.decompress(body) if body[:2] == b"\x1f\x8b" else body)
        except Exception as e:
            print("retry", i, e, file=sys.stderr)
            time.sleep(3 + 5 * i)
    raise SystemExit("horizon failed: " + url)


def unpack(updates):
    """Old calls pass one price per asset; newer ones pass a 256-bit mask plus the set prices."""
    if isinstance(updates, list):
        return {i: p for i, p in enumerate(updates) if p > 0}
    idx = [i for i in range(256) if updates["mask"][i // 8] >> (i % 8) & 1]
    assert len(idx) == len(updates["prices"]), "mask and prices disagree"
    return {i: p for i, p in zip(idx, updates["prices"]) if p > 0}


def decode(envelope):
    tx = xdr.TransactionEnvelope.from_xdr(envelope).v1.tx
    body = tx.operations[0].body
    if body.type.name != "INVOKE_HOST_FUNCTION":
        return body.type.name, None
    fn = body.invoke_host_function_op.host_function
    if fn.invoke_contract is None:
        return fn.type.name, None
    ic = fn.invoke_contract
    name = ic.function_name.sc_symbol.decode()
    contract = StrKey.encode_contract(ic.contract_address.contract_id.contract_id.hash)
    if contract != FEED or name != "set_price":
        return f"{contract}.{name}", None
    ts = scval.to_native(ic.args[1])
    return "set_price", (ts // 1000 if ts > 10**11 else ts, unpack(scval.to_native(ic.args[0])))


def chunk(raw_dir, start, end):
    path = os.path.join(raw_dir, f"{start}.jsonl")
    if os.path.exists(path):
        return
    seen, rows = Counter(), []
    url = f"{H}/accounts/{UPDATER}/transactions?order=asc&limit=100&cursor={start << 32}"
    done = False
    while not done:
        page = get(url)
        recs = page["_embedded"]["records"]
        done = not recs
        for r in recs:
            if r["ledger"] >= end:
                done = True
                break
            if not r["successful"]:
                seen["failed"] += 1
                continue
            kind, got = decode(r["envelope_xdr"])
            seen[kind] += 1
            if got:
                rows.append([r["ledger"], r["created_at"], got[0], got[1]])
        url = page["_links"]["next"]["href"]
    with open(path + ".part", "w") as f:
        f.writelines(json.dumps(r, separators=(",", ":")) + "\n" for r in rows)
    os.replace(path + ".part", path)
    print(start, dict(seen), flush=True)


if __name__ == "__main__":
    assert unpack({"mask": b"\x05" + b"\0" * 31, "prices": [7, 9]}) == {0: 7, 2: 9}
    raw_dir, first, last = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    if len(sys.argv) > 4:
        UPDATER, FEED = sys.argv[4:6]
    os.makedirs(raw_dir, exist_ok=True)
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(lambda s: chunk(raw_dir, s, min(s + STEP, last)), range(first, last, STEP)))
