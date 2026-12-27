.PHONY: demo test test-contracts test-rust test-js verify census eval replay web

# Offline: replays the February 2026 YieldBlox price feed through the trigger bot.
demo:
	cargo run --locked -q -p firebreak-watcher -- replay-feed

test: test-contracts test-rust test-js

test-contracts:
	cargo test --locked -p firebreak-core -p firebreak-guardian -p firebreak-policy -p thin-market-oracle -p firebreak-native -p firebreak-review -p firebreak-door -p firebreak-switch

test-rust:
	cargo test --locked --release -p firebreak-watcher -p firebreak-backfill -p firebreak-replay-lab

test-js:
	node --test eval/real-loans/real-loans.test.ts eval/second-sources/second-sources.test.ts eval/attacks-elsewhere/count.test.ts
	for p in sdk census web; do (cd packages/$$p && npm ci && npm test) || exit 1; done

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

web:
	cd packages/web && npm ci && npm run dev
