"""Record real Stellar mainnet windows as normalized JSONL observations for the watcher's mock mode.

Every line carries a `src` URL that was actually fetched. Nothing is synthesized.

    pip install stellar-sdk requests
    python fixtures/recorded-ledgers/record.py yieldblox   # Feb 2026 attack window (Horizon, 1-year retention)
    python fixtures/recorded-ledgers/record.py live        # last ~2h of Reflector update events (RPC, ~7-day retention)
"""
import json, sys, time, datetime, requests
from stellar_sdk import xdr as X, scval, Asset, Network

H = "https://horizon.stellar.org"
RPC = "https://mainnet.sorobanrpc.com"
REFLECTOR = "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M"
UPDATER = "GC2M2UTZ57GSENZBTPMLPB6QSAL2USIPHMXSUCT2I3V24GYWF3EI6RFA"
POOL = "CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS"
USTRY_ISS = "GCRYUGD5NVARGXT56XEZI5CIFCQETYHAPQQTHO2O3IQZTHDH4LATMYWC"
USDC_ISS = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN"
DEC = 14  # Reflector mainnet SDEX feed decimals (read live: decimals() == 14)
PP = Network.PUBLIC_NETWORK_PASSPHRASE
SAC = {
    Asset("USTRY", USTRY_ISS).contract_id(PP): "USTRY",
    Asset.native().contract_id(PP): "XLM",
    Asset("USDC", USDC_ISS).contract_id(PP): "USDC",
}
# Reflector asset indexes from live assets() (append-only list): USTRY=13, XLM=7.
IDX = {13: Asset("USTRY", USTRY_ISS).contract_id(PP), 7: Asset.native().contract_id(PP)}
ATTACK_TXS = [
    "b810ba4a8d7547bb024f17b58c32cc644533176206d0f8178d4ba0a545cb7597",
    "ae721cacee382bdecac8d2c47286ecd42cb4711f658bb2aec7cba60dc64a31ff",
    "81f304ae627ba294df0f9c0708a58a2fe770b39d65f8cd0efe1d7d6d6cc885a6",
    "3e81a3f7b6e17cc22d0a1f33e9dcf90e5664b125b9e61f108b8d2f082f2d4657",
]


def native(b64):
    return scval.to_native(X.SCVal.from_xdr(b64))


def iso_ts(s):
    return int(datetime.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp())


def trades(start_ts, end_ledger):
    out, cursor = [], str((end_ledger + 1) << 32)
    while True:
        url = f"{H}/trades"
        r = requests.get(url, params={
            "base_asset_type": "credit_alphanum12", "base_asset_code": "USTRY", "base_asset_issuer": USTRY_ISS,
            "counter_asset_type": "credit_alphanum4", "counter_asset_code": "USDC", "counter_asset_issuer": USDC_ISS,
            "order": "desc", "limit": 200, "cursor": cursor}).json()
        recs = r["_embedded"]["records"]
        for t in recs:
            ts = iso_ts(t["ledger_close_time"])
            if ts < start_ts:
                return out
            ledger = int(t["paging_token"].split("-")[0]) >> 32
            out.append({"kind": "trade", "ledger": ledger, "ts": ts, "base": "USTRY", "counter": "USDC",
                        "base_amount": float(t["base_amount"]), "counter_amount": float(t["counter_amount"]),
                        "price": float(t["price"]["n"]) / float(t["price"]["d"]),
                        "src": f"{H}/trades?cursor={t['paging_token']}"})
        if not recs:
            return out
        cursor = recs[-1]["paging_token"]


def yieldblox():
    obs, start_ts, end_ledger = [], iso_ts("2026-02-21T21:00:00Z"), 61340420
    cursor = str((end_ledger + 1) << 32)
    done = False
    while not done:
        r = requests.get(f"{H}/accounts/{UPDATER}/operations",
                         params={"cursor": cursor, "order": "desc", "limit": 100}).json()
        recs = r["_embedded"]["records"]
        if not recs:
            break
        for op in recs:
            cursor = op["paging_token"]
            if iso_ts(op["created_at"]) < start_ts:
                done = True
                break
            p = op.get("parameters")
            if not p or native(p[1]["value"]) != "set_price":
                continue
            prices, ts_ms = native(p[2]["value"]), native(p[3]["value"])
            ledger = int(op["id"]) >> 32
            for i, sac in IDX.items():
                obs.append({"kind": "price", "ledger": ledger, "ts": ts_ms // 1000, "feed": REFLECTOR,
                            "asset": sac, "symbol": SAC[sac], "price": prices[i] / 10**DEC, "raw": str(prices[i]),
                            "src": f"{H}/transactions/{op['transaction_hash']}"})
    obs += trades(start_ts, end_ledger)
    for h in ATTACK_TXS:
        t = requests.get(f"{H}/transactions/{h}").json()
        op = requests.get(f"{H}/transactions/{h}/operations").json()["_embedded"]["records"][0]
        for req in native(op["parameters"][-1]["value"]):
            sac = req["address"].address
            obs.append({"kind": "pool_request", "ledger": t["ledger"], "ts": iso_ts(t["created_at"]), "pool": POOL,
                        "asset": sac, "symbol": SAC.get(sac, sac), "request_type": req["request_type"],
                        "amount": req["amount"] / 1e7, "src": f"{H}/transactions/{h}"})
    return obs


def live():
    def rpc(m, p):
        for attempt in range(5):  # public RPC sometimes returns an empty/HTML body under load
            r = requests.post(RPC, json={"jsonrpc": "2.0", "id": 1, "method": m, "params": p})
            try:
                return r.json()["result"]
            except Exception:
                time.sleep(2 + attempt * 2)
        raise RuntimeError(f"{m} failed: {r.status_code} {r.text[:200]}")
    latest = rpc("getLatestLedger", {})["sequence"]
    start = latest - 1440  # ~2h at ~5s ledgers
    obs, cursor = [], None
    while True:
        params = {"filters": [{"type": "contract", "contractIds": [REFLECTOR]}], "pagination": {"limit": 100}}
        if cursor:
            params["pagination"]["cursor"] = cursor
        else:
            params["startLedger"] = start
        res = rpc("getEvents", params)
        for e in res["events"]:
            topic = [native(t) for t in e["topic"]]
            if topic[:2] != ["REFLECTOR", "update"]:
                continue
            for addr, price in native(e["value"])["update_data"]:
                if addr.address in SAC:
                    obs.append({"kind": "price", "ledger": e["ledger"], "ts": topic[2] // 1000, "feed": REFLECTOR,
                                "asset": addr.address, "symbol": SAC[addr.address], "price": price / 10**DEC,
                                "raw": str(price), "src": f"{RPC} getEvents id={e['id']}"})
        if not res["events"]:
            break
        cursor = res["cursor"]
    first_ts = min(o["ts"] for o in obs) if obs else 0
    obs += trades(first_ts, latest)
    return obs, latest


if __name__ == "__main__":
    which = sys.argv[1]
    here = __file__.rsplit("/", 1)[0].rsplit("\\", 1)[0]
    if which == "yieldblox":
        obs, name = yieldblox(), "yieldblox-2026-02-22.jsonl"
    else:
        obs, latest = live()
        name = f"mainnet-live-{datetime.date.today().isoformat()}.jsonl"
    obs.sort(key=lambda o: (o["ledger"], o["kind"]))
    with open(f"{here}/{name}", "w", newline="\n") as f:
        for o in obs:
            f.write(json.dumps(o) + "\n")
    print(name, len(obs), "observations")
