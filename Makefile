.PHONY: judge demo lock test test-contracts test-rust test-js verify census eval replay compare compare-three compare-past web

# A judge's quick checks, no key and no install: February's attack on saved mainnet prices, every claim read back
# from the network, and the lock's price check on XLM now. Each step is explained in docs/RUN-IT.md.
judge:
	node eval/mainnet-replay/replay.ts
	node scripts/verify-claims.ts
	npx --yes firebreak-check XLM

# Offline: replays the February 2026 YieldBlox price feed through the trigger bot.
demo:
	cargo run --locked -q -p firebreak-watcher -- replay-feed

test: test-contracts test-rust test-js

# The current lock: its tests, then the file to deploy, in target/wasm32v1-none/release. GitHub's Windows machine gives the deployed bytes.
lock:
	cargo test --locked -p firebreak-door
	stellar contract build --locked --package firebreak-door

# The current lock, then the earlier lock, whose test pools still run. The others come after them, because cargo would mix the two builds.
test-contracts:
	cargo test --locked -p firebreak-door
	cargo test --locked -p firebreak-door --no-default-features
	cargo test --locked -p firebreak-core -p firebreak-guardian -p firebreak-policy -p thin-market-oracle -p firebreak-switch -p sample-vault -p sample-sale -p firebreak-feed -p firebreak-owner-delay

test-rust:
	cargo test --locked --release -p firebreak-watcher -p firebreak-backfill -p firebreak-replay-lab -p firebreak-compare

test-js:
	node --test eval/real-loans/real-loans.test.ts eval/real-loans/log.test.ts eval/real-loans/scval.test.ts eval/second-sources/second-sources.test.ts eval/attacks-elsewhere/count.test.ts eval/attacks-elsewhere/quiet.test.ts eval/settings/settings.test.ts eval/worst-price/worst-price.test.ts eval/mainnet-replay/replay.test.ts
	for p in sdk census web adapter; do (cd packages/$$p && npm ci && npm test) || exit 1; done
	# cli and mcp have no lockfile: they install the same way the lender-alarm example does
	for p in cli mcp; do (cd packages/$$p && npm install --no-audit --no-fund && npm test) || exit 1; done
	node --test eval/lenders/count.test.ts scripts/update-json.test.ts scripts/mainnet-replay-log.test.ts scripts/mainnet-dryrun.test.ts scripts/evidence.test.ts scripts/ttl.test.ts scripts/through-the-lock.test.ts scripts/install-lock.test.ts scripts/blend-hashes.test.ts scripts/borrower-crash.test.ts scripts/claims-summary.test.ts scripts/demo.test.ts scripts/mainnet-prepare.test.ts

# Online: checks every testnet ID, transaction hash and WASM hash we publish.
verify:
	bash scripts/verify.sh

# Online: reads mainnet, needs no key.
census:
	cd packages/census && npm ci && npm run census

# Offline: recomputes eval/results.json from the committed price history.
eval:
	cargo run --locked --release -p firebreak-backfill --bin evaluate

# Offline: recomputes eval/replay-yieldblox.json on Blend's own WASM, about 70 s.
replay:
	cargo run --locked --release -p firebreak-replay-lab

# Offline: recomputes eval/compare/results.json, the door against a guarded price feed. Native contracts
# report an error by unwinding, which the release profile switches off.
compare:
	CARGO_PROFILE_RELEASE_PANIC=unwind cargo run --locked --release -p firebreak-compare > eval/compare/results.json

# The same for a feed of three sources: eval/compare/three.json.
compare-three:
	CARGO_PROFILE_RELEASE_PANIC=unwind cargo run --locked --release -p firebreak-compare -- three > eval/compare/three.json

# The pool whose door judges the majority feed: eval/compare/past.json.
compare-past:
	CARGO_PROFILE_RELEASE_PANIC=unwind cargo run --locked --release -p firebreak-compare -- past > eval/compare/past.json

web:
	cd packages/web && npm ci && npm run dev
