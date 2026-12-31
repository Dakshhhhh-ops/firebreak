// One command for a judge: `node demo.ts` (Node 22.18 or newer). On Stellar's test network, with new wallets: a fake price robs the pool
// without a lock, the same request to the pool with lock v3 is refused, and an honest loan goes through. The steps are in scripts/demo.ts.
// Written as CommonJS so Node runs it without a "type" in the root package.json and without a warning.
const { existsSync } = require('node:fs');
const { join } = require('node:path');

if (!existsSync(join(__dirname, 'packages/sdk/node_modules/@stellar/stellar-sdk/package.json'))) {
  console.log('This needs the Stellar SDK once. Run `npm ci --prefix packages/sdk`, then `node demo.ts` again.');
  process.exit(1);
}
import('./scripts/demo.ts');
