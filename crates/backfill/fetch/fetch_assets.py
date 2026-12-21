"""Write data/assets.json: Reflector's index -> contract -> CODE:ISSUER, read live from `assets()` and each `name()`.

    python fetch_assets.py <out.json>
"""
import json, sys
from stellar_sdk import Account, Network, SorobanServer, TransactionBuilder, scval

FEED = "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M"
ANY = "GC2M2UTZ57GSENZBTPMLPB6QSAL2USIPHMXSUCT2I3V24GYWF3EI6RFA"  # simulation source only
rpc = SorobanServer("https://mainnet.sorobanrpc.com")


def call(contract, fn):
    tx = (TransactionBuilder(Account(ANY, 1), Network.PUBLIC_NETWORK_PASSPHRASE, 100)
          .append_invoke_contract_function_op(contract, fn, []).set_timeout(30).build())
    r = rpc.simulate_transaction(tx)
    return scval.to_native(r.results[0].xdr) if r.results else None


out = []
for i, a in enumerate(call(FEED, "assets")):
    out.append({"index": i, "contract": a[1].address, "name": call(a[1].address, "name")})
json.dump(out, open(sys.argv[1], "w", newline="\n"), indent=1)
