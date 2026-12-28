# Records of the test network

- `testnet*.json`: contract IDs, code hashes and transactions of the pools that are there now.
- `evidence/`: what the network returned for each of these transactions (envelope, result, meta, events).
- `archive/`: the runs before, each with its record. `evidence.jsonl` holds one transaction per line, sorted by hash.
- `wasm/`: the built contracts that were deployed.

To see one archived transaction, search for its hash: `grep -h '"hash":"001df658' deployments/archive/*/evidence.jsonl`. `bash scripts/verify.sh` checks the records of today against the network.
