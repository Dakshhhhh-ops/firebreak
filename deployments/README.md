# Records of the test network

- `testnet*.json`: contract IDs, code hashes and transactions of the pools that are there now.
- `testnet-pool-settings.json`: the settings of the visitors' test pools and the largest loan each would pay, read from the network by `scripts/pool-settings.ts` without sending anything. The first screen of the site calculates with them.
- `evidence/`: what the network returned for each of these transactions (envelope, result, meta, events). One line per transaction. The first character of its hash names the file.
- `archive/`: the runs before, each with its record. `evidence.jsonl` holds one transaction per line, sorted by hash.
- `wasm/`: the built contracts that were deployed.

To see one transaction, search for the start of its hash: `grep -rh '"hash":"0044d3a6' deployments/evidence deployments/archive`. `bash scripts/verify.sh` checks the records of today against the network, and `scripts/evidence.ts` reads and writes the files.
