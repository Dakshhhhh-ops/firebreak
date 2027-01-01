# Examples

Small programs that use the lock the way an app, a liquidator or a pool team would. The test-network ones make their own throwaway wallets from Stellar's faucet: no key needed. Node 22.18 or newer.

| File | What it shows | How to run |
|---|---|---|
| [borrow-through-the-door.ts](borrow-through-the-door.ts) | An app borrows with Blend's own toolkit from two equal test pools, one with the lock. At a false price the pool without the lock pays, the lock refuses | `cd examples && npm ci && node borrow-through-the-door.ts`. Testnet, several minutes with the install |
| [through-the-lock.ts](through-the-lock.ts) | The one change an app makes: send Blend's `submit` to the lock's address instead of the pool's | A library, quoted whole in [INTEGRATE.md](../docs/INTEGRATE.md). `node scripts/through-the-lock.ts` runs it on testnet |
| [liquidate-through-the-lock.ts](liquidate-through-the-lock.ts) | A liquidator sends its fill to the lock and reads `Done` or `Refused` | A library, quoted whole in [INTEGRATE.md](../docs/INTEGRATE.md) and tested offline: `node --test scripts/through-the-lock.test.ts` |
| [lender-alarm.yml](lender-alarm.yml) | A GitHub Actions job for your own repository: it opens an issue when the rule would refuse a price of your pool. It only warns | Copy it to `.github/workflows/` in your repository and set the `POOL` variable, as its first lines say |
| [new-pool.json](new-pool.json) | The settings of a new pool with the lock, for `scripts/new-pool.ts` | [NEW-POOL.md](../docs/NEW-POOL.md) |
| [pool-test/](pool-test) | Two pool plans and their saved transactions, for the pool test | `node scripts/pool-test.ts examples/pool-test/one-source.json` ([TEST-YOUR-POOL.md](../docs/TEST-YOUR-POOL.md)) |
| [blend-ui/](blend-ui/README.md) | What Blend's own web app has to change for a pool with the lock, as a patch | [blend-ui/README.md](blend-ui/README.md) |

Shared test pools: anyone can move their test prices. If a run stops with an error about changed prices, run it again in a few minutes. Step-by-step help for everything: [docs/RUN-IT.md](../docs/RUN-IT.md).
