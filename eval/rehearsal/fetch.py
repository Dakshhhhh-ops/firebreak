"""Reads what the rehearsal needs from public servers and records. Sends nothing, signs nothing and needs no key.

    pip install stellar-sdk
    python fetch.py copy                                 both pools, all from one ledger -> fixed-v2.1.json and blnt-fixed.json
    python fetch.py loans <raw folder> <redstone.csv.gz>  the 842 loans of ../real-loans -> loans.jsonl

The copies hold no user of the pools. The owner of each status admin is replaced by a made-up address.
"""
import bisect, gzip, hashlib, json, os, sys, time, urllib.request
from stellar_sdk import Account, Address, Network, StrKey, TransactionBuilder, scval, xdr

HERE = os.path.dirname(os.path.abspath(__file__))
NODE = "https://rpc.lightsail.network"
POOLS = {
    "fixed-v2.1": "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO",
    "blnt-fixed": "CACSQWCMKG45TUHCQ3LXHOB7YEEJH4W376ZHQPXH2IZ3TE4NJHFZMCY7",
}
POLICIES = json.load(open(os.path.join(HERE, "policies.json")))
TOKENS = {p["token"]: asset for asset, p in POLICIES.items()}
STAND_IN = bytes(31) + b"\1"  # the made-up owner


def rpc(method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    for i in range(6):
        try:
            req = urllib.request.Request(NODE, data=body, headers={"user-agent": "reader", "content-type": "application/json"})
            out = json.loads(urllib.request.urlopen(req, timeout=60).read())
            if "result" in out:
                time.sleep(0.4)
                return out["result"]
            problem = out["error"]
        except OSError as e:
            problem = e
        print("retry", i, method, problem, file=sys.stderr)
        time.sleep(3 + 4 * i)
    sys.exit("no answer to " + method)


def simulate(contract, fn, *args):
    """What a call would answer, asked from an account that doesn't exist. Nothing is signed or sent."""
    source = Account(StrKey.encode_ed25519_public_key(bytes(32)), 0)
    tx = TransactionBuilder(source, Network.PUBLIC_NETWORK_PASSPHRASE, 100).add_time_bounds(0, 0)
    tx = tx.append_invoke_contract_function_op(contract, fn, list(args)).build()
    r = rpc("simulateTransaction", {"transaction": tx.to_xdr()})
    if "error" in r:
        print("  no answer:", fn, r["error"].splitlines()[0][:120], file=sys.stderr)
        return None, []
    foot = xdr.SorobanTransactionData.from_xdr(r["transactionData"]).resources.footprint
    return scval.to_native(xdr.SCVal.from_xdr(r["results"][0]["xdr"])), foot.read_only + foot.read_write


def entry_key(contract, key, durability="PERSISTENT"):
    return xdr.LedgerKey(
        xdr.LedgerEntryType.CONTRACT_DATA,
        contract_data=xdr.LedgerKeyContractData(Address(contract).to_xdr_sc_address(), key, xdr.ContractDataDurability[durability]),
    )


def of_a_contract(k):
    """Entries of contracts only: no account, no trust line, no signature's number."""
    d = k.contract_data
    return bool(k.contract_code) or bool(d and d.contract.contract_id and not d.key.nonce_key)


def keys_of(pool):
    """Everything that the pool's owner, a borrower or a liquidator may read, besides their own entries."""
    keys, calls = {}, []
    address, number, name = scval.to_address, scval.to_uint32, lambda kind, v: scval.to_enum(kind, v)

    def read(contract, fn, *args):
        answer, foot = simulate(contract, fn, *args)
        keys.update({k.to_xdr(): None for k in foot if of_a_contract(k)})
        return answer

    admin = read(pool, "get_admin").address
    oracle = read(pool, "get_config")["oracle"].address
    read(pool, "get_reserve_list")
    owner = read(admin, "get_owner").address
    read(admin, "transfer_ownership", address(admin), number(rpc("getLatestLedger", {})["sequence"] + 1000))
    for status in (0, 2, 3, 4):
        read(admin, "set_status", address(pool), number(status))
    read(pool, "update_status")
    read(oracle, "decimals")
    for token, p in ((p["token"], p["policy"]) for p in POLICIES.values()):
        read(pool, "get_reserve", address(token))
        read(oracle, "lastprice", name("Stellar", address(token)))
        read(token, "balance", address(pool))
        read(token, "decimals")
        named = lambda a: name("Stellar", address(a["Stellar"])) if "Stellar" in a else name("Other", scval.to_symbol(a["Other"]))
        read(p["feed"], "prices", named(p["feed_asset"]), number(20))
        read(p["feed"], "lastprice", named(p["feed_asset"]))
        read(p["feed"], "resolution")
        read(p["feed"], "decimals")
        for source in (r["source"] for r in p["refs"]):
            if "Sep40" in source:
                read(source["Sep40"][0], "decimals")
                read(source["Sep40"][0], "lastprice", named(source["Sep40"][1]))
            else:
                read(source["Chainlink"][0], "latest_round", scval.to_bytes(bytes.fromhex(source["Chainlink"][1])), number(18))
    # The feed may write a round while this runs, so also the rounds before and after the ones that it names now.
    round_now = int(time.time()) // 300 * 300
    for at in range(round_now - 3 * 3600, round_now + 900, 300):
        keys[entry_key(p["feed"], scval.to_uint64(at * 1000), "TEMPORARY").to_xdr()] = None
    # What a loan reads as well: rewards and fees. Some of these don't exist, and the copy says so.
    symbol = lambda *a: scval.to_vec([scval.to_symbol(a[0])] + [number(i) for i in a[1:]])
    for key in [symbol("EmisData", i) for i in range(6)] + [symbol("ProtocolFees")]:
        keys[entry_key(pool, key).to_xdr()] = None
    return keys, admin, owner


def limits():
    """The most that the main network lets one transaction use."""
    settings = [xdr.ConfigSettingID["CONFIG_SETTING_CONTRACT_" + n] for n in ("COMPUTE_V0", "LEDGER_COST_V0", "LEDGER_COST_EXT_V0")]
    keys = [xdr.LedgerKey(xdr.LedgerEntryType.CONFIG_SETTING, config_setting=xdr.LedgerKeyConfigSetting(s)).to_xdr() for s in settings]
    found = [xdr.LedgerEntryData.from_xdr(e["xdr"]).config_setting for e in rpc("getLedgerEntries", {"keys": keys})["entries"]]
    compute, cost, more = (next(c for c in found if c.config_setting_id == s) for s in settings)
    return {
        "instructions": compute.contract_compute.tx_max_instructions.int64,
        "memory": compute.contract_compute.tx_memory_limit.uint32,
        "entries": more.contract_ledger_cost_ext.tx_max_footprint_entries.uint32,
        "written": cost.contract_ledger_cost.tx_max_write_ledger_entries.uint32,
    }


def copy():
    found = {name: keys_of(pool) for name, pool in POOLS.items()}
    keys = list(dict.fromkeys(k for ks, _, _ in found.values() for k in ks))
    print(len(keys), "keys")
    most = limits()
    while True:  # all from one ledger
        parts = [rpc("getLedgerEntries", {"keys": keys[i:i + 200]}) for i in range(0, len(keys), 200)]
        if len({p["latestLedger"] for p in parts}) == 1:
            break
    ledger = parts[0]["latestLedger"]
    closed = int(rpc("getLedgers", {"startLedger": ledger, "pagination": {"limit": 1}})["ledgers"][0]["ledgerCloseTime"])
    entries = {e["key"]: e for p in parts for e in p["entries"]}
    for name, (ks, admin, owner) in found.items():
        account = StrKey.decode_ed25519_public_key(owner)
        rows, code = [], {}
        for k in ks:
            if k not in entries:
                continue
            e = entries[k]
            raw = xdr.LedgerEntryData.from_xdr(e["xdr"]).to_xdr_bytes().replace(account, STAND_IN)
            d = xdr.LedgerEntryData.from_xdr_bytes(raw)
            if d.contract_code:
                assert hashlib.sha256(d.contract_code.code).digest() == d.contract_code.hash.hash
            elif d.contract_data.val.instance and d.contract_data.val.instance.executable.wasm_hash:
                code[Address.from_xdr_sc_address(d.contract_data.contract).address] = d.contract_data.val.instance.executable.wasm_hash.hash.hex()
            rows.append({"xdr": d.to_xdr(), "changed": e["lastModifiedLedgerSeq"], "until": e.get("liveUntilLedgerSeq")})
        assert any(STAND_IN in xdr.LedgerEntryData.from_xdr(r["xdr"]).to_xdr_bytes() for r in rows), "the owner was not found"
        head = {"pool": POOLS[name], "status_admin": admin, "ledger": ledger, "closed_at": closed, "limits": most, "code_sha256": code}
        with open(os.path.join(HERE, name + ".json"), "w", newline="\n") as f:
            f.write(json.dumps(head, indent=1)[:-2] + ',\n "absent": [\n' + ",\n".join(json.dumps(k) for k in ks if k not in entries))
            f.write('\n ],\n "entries": [\n' + ",\n".join(json.dumps(r) for r in rows) + "\n ]\n}\n")
        print(name, len(rows), "entries,", len(code), "contracts, ledger", ledger, time.strftime("%d %b %Y %H:%M:%S UTC", time.gmtime(closed)))


def loans(raw, redstone):
    """What each loan asked of its pool, and what the ledger says about the pool and the borrower before and after it."""
    wanted = {}
    for row in map(json.loads, open(os.path.join(HERE, "..", "real-loans", "requests.jsonl"))):
        name = {"Fixed v2.1": "fixed-v2.1", "BLNT Fixed": "blnt-fixed"}.get(row["pool"])
        if name and row["loans"]:
            wanted[row["tx"]] = name
    second = {}
    for asset, ledger, at, price in (line.strip().split(",") for line in gzip.open(redstone, "rt")):
        second.setdefault(asset, []).append((int(ledger), int(at), int(price)))
    text = lambda d: {str(k): str(v) for k, v in d.items()}
    rows = []
    for t in map(json.loads, open(os.path.join(raw, "loan-transactions.jsonl"))):
        if t["txHash"] not in wanted:
            continue
        name = wanted[t["txHash"]]
        pool, calls, used = POOLS[name], [], {}
        for event in (xdr.DiagnosticEvent.from_xdr(d).event for d in t["diagnosticEventsXdr"]):
            topics, data = event.body.v0.topics, event.body.v0.data
            if topics[0] == scval.to_symbol("core_metrics"):  # what the network counted for the whole transaction
                used[scval.to_native(topics[1])] = scval.to_native(data)
            if topics[0] != scval.to_symbol("fn_call") or topics[1] != scval.to_bytes(StrKey.decode_contract(pool)):
                continue
            fn, args = scval.to_native(topics[2]), scval.to_native(data)
            if fn in ("submit", "submit_with_allowance", "flash_loan"):
                assert fn == "flash_loan" or args[0] == args[1] == args[2], "somebody else pays or gets the money"
                call = {"fn": fn, "list": [[r["request_type"], TOKENS[r["address"].address], str(r["amount"])] for r in args[-1]]}
                if fn == "flash_loan":
                    call["loan"] = [TOKENS[args[1]["asset"].address], str(args[1]["amount"])]
                calls.append(call)
        sides = {"before": {"position": None, "reserves": {}, "tokens": {}}, "after": {"position": None, "reserves": {}, "tokens": {}}}
        fees = {}
        for change in xdr.TransactionMeta.from_xdr(t["resultMetaXdr"]).v4.operations[0].changes.ledger_entry_changes:
            side = sides["before" if change.state else "after"]
            entry = change.state or change.updated or change.created
            d = entry and entry.data.contract_data
            if not d or not d.contract.contract_id or d.key.type != xdr.SCValType.SCV_VEC:
                continue
            contract, key, value = Address.from_xdr_sc_address(d.contract).address, scval.to_native(d.key), scval.to_native(d.val)
            if contract == pool and key[0] == "Positions":
                assert side["position"] is None or not change.state, "a second position changed"
                side["position"] = [text(value[k]) for k in ("liabilities", "collateral", "supply")]
            elif contract == pool and key[0] == "ResData":
                side["reserves"][TOKENS[key[1].address]] = text(value)
            elif contract == pool and key[0] == "ProtocolFees":  # one entry for all assets, only at BLNT Fixed
                fees[id(side)] = {TOKENS[a.address]: text(v) for a, v in value.items()}
            elif contract in TOKENS and key == ["Balance", Address(pool)]:
                side["tokens"][TOKENS[contract]] = str(value["amount"])
        for side in sides.values():
            for asset, fee in fees.get(id(side), {}).items():
                if asset in side["reserves"]:
                    side["reserves"][asset]["fee"] = fee
        newest = {a: list(prices[bisect.bisect_left(prices, (t["ledger"],)) - 1][1:]) for a, prices in second.items()}
        head = {"tx": t["txHash"], "at": int(t["createdAt"]), "pool": name, "calls": calls, "used": [used["cpu_insn"], used["mem_byte"]], "second": newest}
        rows.append(((t["ledger"], t["applicationOrder"]), json.dumps({**head, **sides}, separators=(",", ":"))))
    assert len(rows) == len(wanted) == 842
    with open(os.path.join(HERE, "loans.jsonl"), "w", newline="\n") as f:
        f.write("\n".join(line for _, line in sorted(rows)) + "\n")
    print("loans.jsonl", len(rows), "loans")


if __name__ == "__main__":
    {"copy": copy, "loans": loans}[sys.argv[1]](*sys.argv[2:])
