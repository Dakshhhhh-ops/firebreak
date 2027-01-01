// Reads the copied pool's books as they are on the main network now, the way the page does, and prints { books, saved }:
//   node scripts/browser-tests/newest-books.mjs > newest.json
// `books` is what the page makes of them. `saved` is eval/rehearsal/fixed-v2.1.json with the network's own new entries in it, for
// Stellar's host. So the comparison in evidence-real-copy.yml runs on new books, too. Read only.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = new URL("../../", import.meta.url),
  web = new URL("packages/web/", root),
  need = createRequire(new URL("package.json", web));
const { createServer } = await import(pathToFileURL(need.resolve("vite"))),
  { StrKey, xdr } = await import(pathToFileURL(need.resolve("@stellar/stellar-sdk")));
const json = (f) => JSON.parse(readFileSync(new URL(f, root), "utf8")),
  saved = json("eval/rehearsal/fixed-v2.1.json"),
  dated = json("packages/web/src/generated/realpool.json");
const vite = await createServer({
  root: fileURLToPath(web),
  server: { middlewareMode: true },
  appType: "custom",
  logLevel: "error",
});
try {
  const { fresh } = await vite.ssrLoadModule("/src/real/fresh.ts"),
    { contractOf, entriesOf } = await vite.ssrLoadModule("/src/real/xdr.ts"),
    { liveTransport } = await vite.ssrLoadModule("/../census/src/transport.ts");
  const key = (a) => Buffer.from(a[0] === "G" ? StrKey.decodeEd25519PublicKey(a) : StrKey.decodeContract(a));
  const net = liveTransport(),
    keyOf = (x) => {
      const d = xdr.LedgerEntryData.fromXDR(x, "base64").contractData;
      return d
        ? xdr.LedgerKey.contractData(
            new xdr.LedgerKeyContractData({ contract: d.contract, key: d.key, durability: d.durability }),
          ).toXDR("base64")
        : null;
    };
  let asked, got;
  const books = await fresh(
    {
      ...net,
      rpc: async (url, method, params) => {
        const r = await net.rpc(url, method, params);
        if (method === "getLedgerEntries" && !asked) {
          asked = params.keys;
          got = r.entries;
        }
        return r;
      },
    },
    dated,
  );
  // The owner stays the made-up one of the saved copy, as on the page. It is inside the admin contract's own entry, so its 32 bytes are swapped there.
  const read = (x) => {
    const d = xdr.LedgerEntryData.fromXDR(x, "base64"),
      id = contractOf(d);
    return id ? { id, ...entriesOf(d) } : null;
  };
  const owner = got
    .map((e) => read(e.xdr))
    .filter((r) => r?.id === dated.ids.admin)
    .flatMap((r) => r.entries)
    .find(([, , k]) => k[1]?.[0]?.[1] === "Owner")[3][1];
  const swap = (x) => {
    const b = Buffer.from(x, "base64"),
      at = b.indexOf(key(owner));
    if (at < 0) throw new Error("no owner");
    b.set(key(dated.ids.owner), at);
    return b.toString("base64");
  };
  const fromNet = got.map((e) => ({
      ...e,
      xdr: read(e.xdr)?.id === dated.ids.admin && read(e.xdr).code ? swap(e.xdr) : e.xdr,
    })),
    kept = saved.entries.filter((e) => !asked.includes(keyOf(e.xdr)));
  // Both files have to hold the same, or the comparison would find our mistake and not one of the page.
  const sorted = (all) =>
    all
      .map((e) => JSON.stringify(e))
      .sort()
      .join("\n");
  if (sorted(fromNet.flatMap((e) => read(e.xdr)?.entries ?? [])) !== sorted(books.entries))
    throw new Error("the two files don't hold the same books");
  process.stdout.write(
    JSON.stringify({
      books,
      saved: {
        ...saved,
        ledger: books.ledger,
        closed_at: books.closed_at,
        entries: [...kept, ...fromNet.map((e) => ({ ...saved.entries[0], xdr: e.xdr }))],
      },
    }),
  );
  console.error(
    `books of ledger ${books.ledger}, ${new Date(books.closed_at * 1000).toISOString()}: ${fromNet.length} entries from the network, ${kept.length} kept from the saved copy`,
  );
} finally {
  await vite.close();
}
