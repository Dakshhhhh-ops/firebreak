"""Reads what recompute.ts and the Rust test need from public servers, slowly. Sends nothing and needs no key.

    pip install stellar-sdk
    python fetch.py redstone <raw dir> 64545000 66217800   prices RedStone wrote for XLM, USDC and EURC, several hours, resumable
    python fetch.py pack <raw dir>                         puts them into redstone.csv.gz
    python fetch.py compare                                do those match RedStone's own events of the last seven days?
    python fetch.py ustry                                  RedStone's prices of USTRY around 22 February 2026 and in the last seven days
    python fetch.py chainlink                              all prices Chainlink's contract keeps for them
    python fetch.py usdc                                   what Reflector's feed of Stellar's own exchange says about USDC
    python fetch.py contracts                              code and entries of the price contracts at one ledger -> contracts.json

RedStone: Horizon's list of what its three updater accounts did. The prices are inside the signed payload of each call.
"""
import glob, gzip, hashlib, json, os, statistics, sys, time, urllib.request
from stellar_sdk import Account, Address, Network, StrKey, TransactionBuilder, scval, xdr

HERE = os.path.dirname(os.path.abspath(__file__))
HORIZON, NODE = "https://horizon.stellar.org", "https://rpc.lightsail.network"
POLICIES = json.load(open(os.path.join(HERE, "policies.json")))
REDSTONE, CHAINLINK = POLICIES["XLM"]["policy"]["refs"][0]["source"]["Sep40"][0], POLICIES["XLM"]["policy"]["refs"][1]["source"]["Chainlink"][0]
ORACLE = "CCVTVW2CVA7JLH4ROQGP3CU4T3EXVCK66AZGSM4MUQPXAI4QHCZPOATS"  # what both pools ask for prices
# Behind them: where RedStone's prices are written, and by whom. Where Chainlink keeps its rounds.
STORE, KEEPER = "CA526Y2NQWGWVVQ7RFFPGAZMU66PSYJ3UC2MTVAV4ZU7OM5BOPHDXUSG", "CAAFKBE6AMTERARISMMT4TCC4UGNO35XCKQNC5XVLL5WY5GRWXH6AMIO"
ISSUER = "CBWUSO5XZICR4FPKAQ4YDIYNZ2T26QMKUHWOSMPMWTXHFP3SJTAXGNCK"  # the feed of USTRY's issuer
UPDATERS = ["GASNOA72CECDUZ5GEUK6WFINSASEG6R3WYZB2DE2CGDU7YI7GC2QPSFX", "GBES67CMQHFXTDNO7NTW7IP5GHJ2K5NSLWXN5JP7BVQR7JLDIKBT3NTF", "GARZ4YWUOMCVPFTYI57N3TQEU6PM52RGG3Y46DVOBB4TG3TG7JORFQCK"]
NAMES = {"XLM": "XLM", "USDC": "USDC", "EUROC": "EURC"}  # RedStone's name for the asset, and ours


def ask(url, body=None):
    for i in range(8):
        try:
            req = urllib.request.Request(url, data=body and json.dumps(body).encode(), headers={"user-agent": "reader", "accept-encoding": "gzip", "content-type": "application/json"})
            raw = urllib.request.urlopen(req, timeout=90).read()
            time.sleep(0.4)
            return json.loads(gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw)
        except OSError as e:
            print("retry", i, e, file=sys.stderr)
            time.sleep(3 + 4 * i)
    raise SystemExit("failed: " + url)


def rpc(method, params):
    out = ask(NODE, {"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
    return out["result"] if "result" in out else sys.exit(f"{method}: {out['error']}")


def simulate(contract, fn, *args):
    """What a call would answer, asked from an account that doesn't exist. Nothing is signed or sent."""
    tx = TransactionBuilder(Account(StrKey.encode_ed25519_public_key(bytes(32)), 0), Network.PUBLIC_NETWORK_PASSPHRASE, 100).add_time_bounds(0, 0).append_invoke_contract_function_op(contract, fn, list(args)).build()
    r = rpc("simulateTransaction", {"transaction": tx.to_xdr()})
    return r if "error" not in r else sys.exit(f"{fn}: {r['error'][:300]}")


def save(name, rows):
    with open(os.path.join(HERE, name), "wb") as f:
        f.write(gzip.compress(("\n".join(rows) + "\n").encode(), 9, mtime=0))
    print(name, len(rows), "prices")


# ---- RedStone
def payload(b):
    """The signed packages in RedStone's payload, read from its end. {feed: [(time in ms, price), one for each signature]}"""
    assert b[-9:] == bytes.fromhex("000002ed57011e0000"), "not a RedStone payload"
    p, out = len(b) - 9, {}

    def back(n):
        nonlocal p
        p -= n
        return b[p:p + n]

    back(int.from_bytes(back(3), "big"))  # a note that nobody signed
    for _ in range(int.from_bytes(back(2), "big")):
        back(65)  # the signature
        points, size, at = (int.from_bytes(back(n), "big") for n in (3, 4, 6))
        for _ in range(points):
            price = int.from_bytes(back(size), "big")
            out.setdefault(back(32).rstrip(b"\0").decode(), []).append((at, price))
    assert p == 0
    return out


def written(op):
    """{feed: [(time, price)]} of a call to write_prices, else nothing."""
    call = [p["value"] for p in op.get("parameters") or []]
    if op["type"] != "invoke_host_function" or [scval.to_native(v) for v in call[:2]] != [Address(STORE), "write_prices"]:
        return {}
    feeds = [f for f in scval.to_native(call[3]) if f in NAMES]
    got = payload(scval.to_native(call[4])) if feeds else {}
    return {f: got[f] for f in feeds if f in got}


def redstone(raw, first, last):
    os.makedirs(raw, exist_ok=True)
    in_ledger = lambda op: int(op["id"]) >> 32  # an id counts the operations of all ledgers, in the order they ran
    for i, account in enumerate(UPDATERS):
        path = os.path.join(raw, f"{i}-{first}.jsonl")
        cursor = open(path + ".cursor").read() if os.path.exists(path + ".cursor") else str(int(first) << 32)
        while cursor != "done":
            page = ask(f"{HORIZON}/accounts/{account}/operations?limit=200&order=asc&cursor={cursor}")["_embedded"]["records"]
            with open(path, "a") as f:
                for op in page:
                    got = in_ledger(op) <= int(last) and written(op)
                    if got:
                        f.write(json.dumps([int(op["id"]), op["created_at"], op["transaction_hash"], op["transaction_successful"], got]) + "\n")
            cursor = "done" if not page or in_ledger(page[-1]) > int(last) else page[-1]["paging_token"]
            open(path + ".cursor", "w").write(cursor)
    pack(raw)


def pack(raw):
    calls = {}  # by transaction: a run that was cut off may have saved some twice
    for path in glob.glob(os.path.join(raw, "*.jsonl")):
        for op, _, tx, ok, feeds in map(json.loads, open(path)):
            if ok:
                calls[tx] = (op >> 32, op, feeds)
    rows = []
    for feed, asset in NAMES.items():
        newest = written_in = 0
        for ledger, _, at, prices in sorted((ledger, op, f[feed][0][0], [p for _, p in f[feed]]) for ledger, op, f in calls.values() if f.get(feed)):
            if at > newest and ledger > written_in:  # the contract keeps a price only if it is newer, and only one in a ledger
                newest, written_in = at, ledger
                rows.append(f"{asset},{ledger},{at // 1000},{int(statistics.median(prices))}")
    save("redstone.csv.gz", rows)


def events():
    """What RedStone's contract itself says it stored: (ledger, time, price, who brought it, transaction). Public servers keep that for seven days."""
    start, end = rpc("getHealth", {})["oldestLedger"] + 100, rpc("getLatestLedger", {})["sequence"] - 5
    at, page = start, {"startLedger": start, "pagination": {"limit": 1000}}
    while at < end:
        got = rpc("getEvents", {"filters": [{"type": "contract", "contractIds": [STORE]}], **page})
        for e in got["events"]:
            write = scval.to_native(scval.to_native(e["value"]))
            for u in write["updated_feeds"]:
                yield e["ledger"], u["package_timestamp"] // 1000, u["price"], write["updater"].address, e["txHash"]
        page = {"pagination": {"limit": 1000, "cursor": got["cursor"]}}
        at = int(got["cursor"].split("-")[0]) >> 32


def compare():
    """Did RedStone's contract store what we worked out from the signed payloads?"""
    ours = {}
    for row in gzip.open(os.path.join(HERE, "redstone.csv.gz"), "rt"):
        asset, ledger, at, price = row.strip().split(",")
        ours[(int(ledger), int(at), int(price))] = asset
    stored = list(events())
    said, start, last = {e[:3] for e in stored}, stored[0][0], max(k[0] for k in ours)
    due = [k for k in ours if start <= k[0]]
    print(f"{sum(k in said for k in due)} of our {len(due)} prices from ledger {start} to {last} are in the contract's own events. Not there:", [(ours[k], *k) for k in due if k not in said])
    print("Anybody may bring a signed price. Accounts that did, besides the three we read:", sorted({e[3] for e in stored} - set(UPDATERS)) or "none")


def ustry():
    """RedStone's prices of USTRY around 22 February 2026 and in the last seven days. The events don't name the token, so the signed payload has to."""
    NAMES.clear()
    NAMES["USTRY"] = "USTRY"
    rows = []

    def look(ops):
        for op in ops:
            got = op["transaction_successful"] and written(op).get("USTRY")
            if got:
                rows.append(f"{int(op['id']) >> 32},{got[0][0] // 1000},{int(statistics.median(p for _, p in got))},{op['transaction_hash']}")

    cursor = 61329500 << 32  # 21 February, 07:00. The two other accounts wrote no USTRY price until the next morning.
    while cursor >> 32 < 61346500:
        page = ask(f"{HORIZON}/accounts/{UPDATERS[0]}/operations?limit=200&order=asc&cursor={cursor}")["_embedded"]["records"]
        look(page)
        cursor = int(page[-1]["id"])
    token = json.load(open(os.path.join(HERE, "ustry.json")))["USTRY"]["token"]
    now = scval.to_native(xdr.SCVal.from_xdr(simulate(REDSTONE, "lastprice", scval.to_enum("Stellar", scval.to_address(token)))["results"][0]["xdr"]))["price"]
    for tx in dict.fromkeys(e[4] for e in events() if abs(e[2] / now - 1) < 0.005):
        look(ask(f"{HORIZON}/transactions/{tx}/operations")["_embedded"]["records"])
    with open(os.path.join(HERE, "redstone-ustry.csv"), "w", newline="\n") as f:
        f.write("\n".join(rows) + "\n")
    print("redstone-ustry.csv", len(rows), "prices")


# ---- Chainlink
def chainlink():
    rows = []
    for asset, p in POLICIES.items():
        feed = scval.to_bytes(bytes.fromhex(p["policy"]["refs"][1]["source"]["Chainlink"][1]))
        answer = lambda r: scval.to_native(xdr.SCVal.from_xdr(r["results"][0]["xdr"]))
        last = answer(simulate(KEEPER, "latest_round", scval.to_vec([feed])))[0]["round_id"]
        for start in range(1, last + 1, 40):
            for r in answer(simulate(KEEPER, "round_range", feed, scval.to_uint64(start), scval.to_uint64(min(last, start + 39)))):
                rows.append(f"{asset},{r['ledger_seq']},{r['timestamp']},{r['answer']}")
    save("chainlink.csv.gz", rows)


# ---- Reflector's feed of Stellar's own exchange
def usdc():
    feed, name = "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M", scval.to_enum("Stellar", scval.to_address(POLICIES["USDC"]["token"]))
    for fn, *args in (["base"], ["decimals"], ["prices", name, scval.to_uint32(20)]):
        r = simulate(feed, fn, *args)
        print("ledger", r["latestLedger"], fn, scval.to_native(xdr.SCVal.from_xdr(r["results"][0]["xdr"])))


# ---- The price contracts themselves
def contracts():
    keys, ledger, calls, feeds = {}, None, {}, set()
    named = lambda a: scval.to_enum("Stellar", scval.to_address(a["Stellar"])) if "Stellar" in a else scval.to_enum("Other", scval.to_symbol(a["Other"]))
    def read(contract, fn, *args):
        calls[(contract, fn, *(a.to_xdr() for a in args))] = (contract, fn, *args)
    for file in ("policies.json", "ustry.json"):
        for p in json.load(open(os.path.join(HERE, file))).values():
            feed, name = p["policy"]["feed"], named(p["policy"]["feed_asset"])
            feeds.add(feed)
            read(feed, "prices", name, scval.to_uint32(20))
            read(feed, "resolution")
            asked = [(feed, name)] + [(s[0], named(s[1])) for s in (r["source"].get("Sep40") for r in p["policy"]["refs"]) if s]
            if file == "policies.json":
                asked.append((ORACLE, named({"Stellar": p["token"]})))
            for contract, asset in asked:
                read(contract, "decimals")
                read(contract, "lastprice", asset)
            for proxy, feed_id in (r["source"]["Chainlink"] for r in p["policy"]["refs"] if "Chainlink" in r["source"]):
                read(proxy, "latest_round", scval.to_bytes(bytes.fromhex(feed_id)), scval.to_uint32(18))
    for call in calls.values():
        r = simulate(*call)
        ledger = ledger or r["latestLedger"]
        foot = xdr.SorobanTransactionData.from_xdr(r["transactionData"]).resources.footprint
        keys.update({k.to_xdr(): 0 for k in foot.read_only + foot.read_write})
    got = rpc("getLedgerEntries", {"keys": list(keys)})
    assert len(got["entries"]) == len(keys) <= 200, "an entry is missing"
    at = got["latestLedger"]
    closed = rpc("getLedgers", {"startLedger": at, "pagination": {"limit": 1}})["ledgers"][0]
    code = {}
    for e in got["entries"]:
        d = xdr.LedgerEntryData.from_xdr(e["xdr"])
        if d.contract_code:
            assert hashlib.sha256(d.contract_code.code).digest() == d.contract_code.hash.hash
        elif d.contract_data and d.contract_data.val.instance:
            name = Address.from_xdr_sc_address(d.contract_data.contract).address
            code[name] = d.contract_data.val.instance.executable.wasm_hash.hash.hex()
            # A feed keeps each round under its time, so a new round needs a key we don't have.
            assert name not in feeds | {ISSUER} or e["lastModifiedLedgerSeq"] <= ledger, "the feed wrote a round meanwhile, run it again"
    with open(os.path.join(HERE, "contracts.json"), "w", newline="\n") as f:
        rows = [json.dumps({k: e[k] for k in ("xdr", "lastModifiedLedgerSeq", "liveUntilLedgerSeq")}) for e in got["entries"]]
        f.write(f'{{\n"ledger": {at},\n"closed_at": {int(closed["ledgerCloseTime"])},\n"code_sha256": {json.dumps(code, indent=1)},\n"entries": [\n' + ",\n".join(rows) + "\n]\n}\n")
    print("contracts.json", len(rows), "entries of", len(code), "contracts at ledger", at, time.strftime("%d %b %Y %H:%M:%S UTC", time.gmtime(int(closed["ledgerCloseTime"]))))


if __name__ == "__main__":
    {"redstone": redstone, "pack": pack, "compare": compare, "ustry": ustry, "chainlink": chainlink, "usdc": usdc, "contracts": contracts}[sys.argv[1]](*sys.argv[2:])
