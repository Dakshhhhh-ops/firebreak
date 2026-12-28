// Reads the copied pool's books as they are on the main network now, the way the page does, and prints { books, saved }:
//   node scripts/browser-tests/newest-books.mjs > newest.json
// `books` is what the page makes of them. `saved` is eval/rehearsal/fixed-v2.1.json with the network's own new entries in it, for
// Stellar's host. So the comparison in real-copy.yml runs on new books, too. Read only.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url), web = new URL('packages/web/', root), need = createRequire(new URL('package.json', web));
const { createServer } = await import(pathToFileURL(need.resolve('vite'))), { xdr } = await import(pathToFileURL(need.resolve('@stellar/stellar-sdk')));
const json = (f) => JSON.parse(readFileSync(new URL(f, root), 'utf8')), saved = json('eval/rehearsal/fixed-v2.1.json'), dated = json('packages/web/src/generated/realpool.json');
const vite = await createServer({ root: fileURLToPath(web), server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const { fresh } = await vite.ssrLoadModule('/src/real/fresh.ts'), { liveTransport } = await vite.ssrLoadModule('/../census/src/transport.ts');
  const net = liveTransport(), keyOf = (x) => { const d = xdr.LedgerEntryData.fromXDR(x, 'base64').contractData; return d ? xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: d.contract, key: d.key, durability: d.durability })).toXDR('base64') : null; };
  let asked, got;
  const books = await fresh({ ...net, rpc: async (url, method, params) => { const r = await net.rpc(url, method, params); if (method === 'getLedgerEntries' && !asked) { asked = params.keys; got = r.entries; } return r; } }, dated);
  // The owner stays the made-up one of the saved copy, as on the page.
  const isOwner = (x) => { const k = xdr.LedgerEntryData.fromXDR(x, 'base64').contractData?.key; return k?.type === 'scvVec' && k.toXDR('base64') === xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Owner')]).toXDR('base64'); };
  const fromNet = got.filter((e) => !isOwner(e.xdr)), kept = saved.entries.filter((e) => { const k = keyOf(e.xdr); return !k || !asked.includes(k) || isOwner(e.xdr); });
  process.stdout.write(JSON.stringify({ books, saved: { ...saved, ledger: books.ledger, closed_at: books.closed_at, entries: [...kept, ...fromNet.map((e) => ({ ...saved.entries[0], xdr: e.xdr }))] } }));
  console.error(`books of ledger ${books.ledger}, ${new Date(books.closed_at * 1000).toISOString()}: ${fromNet.length} entries from the network, ${kept.length} kept from the saved copy`);
} finally { await vite.close(); }
