// Read-only. Capture both price contracts and one Horizon book for offline review.
import { readFileSync, writeFileSync } from "node:fs";
import { Asset, Networks, Address, xdr } from "@stellar/stellar-sdk";
import { Chain, MAINNET_RPC_BACKUP } from "./chain.ts";
import { liveTransport } from "./transport.ts";
import { issuer, url, depth } from "../../web/src/lib/depth.ts";

const policy = JSON.parse(readFileSync(new URL("../../../crates/watcher/policies/fixed-v2.1.json", import.meta.url)));
const token = name => policy.reserves.find(r => r.name === name).token;
if (new Asset("USDC", issuer).contractId(Networks.PUBLIC) !== token("USDC")) throw Error("Wrong quote asset");
const chain = new Chain(liveTransport({}, 2, MAINNET_RPC_BACKUP));
const symbol = s => xdr.ScVal.scvSymbol(s);
async function read(id, kind, asset) {
  const key = xdr.ScVal.scvVec([symbol(kind), asset]);
  const [quote, decimals] = await Promise.all([chain.call(id, "lastprice", key), chain.call(id, "decimals")]);
  if (!quote.ok || !decimals.ok || !quote.value) throw Error("Unreadable feed " + id);
  return { id, price: String(quote.value.price), decimals: Number(decimals.value),
    ts: Number(quote.value.timestamp), ledger: quote.latestLedger };
}
const venueUrl = "https://api.exchange.coinbase.com/products/XLM-USD/ticker";
const [primary, reference, book, ticker] = await Promise.all([
  read(policy.feed, "Other", symbol("XLM")),
  read(policy.reference_feed, "Stellar", new Address(token("XLM")).toScVal()),
  fetch(url, { signal: AbortSignal.timeout(15000) }),
  fetch(venueUrl, { signal: AbortSignal.timeout(15000) }),
]);
if (!ticker.ok) throw Error("Coinbase " + ticker.status);
const { price, trade_id, time } = await ticker.json();
const venue = { price, trade_id, time, url: venueUrl };
if (!book.ok) throw Error("Horizon " + book.status);
const ledger = Number(book.headers.get("latest-ledger"));
const { bids, base, counter } = await book.json();
const now = Math.floor(Date.now() / 1000);
const sample = { now, ledger, primary, reference, venue, bids, base, counter };
const age = now - Math.floor(Date.parse(time) / 1000);
if (!(age >= 0 && age <= 600 && Number(price) > 0 && trade_id)) throw Error("Stale or missing venue trade");
if (!ledger || !bids.length || !depth(sample, 100) || primary.id === reference.id ||
  [primary, reference].some(q => !Number.isSafeInteger(q.ts) || q.ts > now || now - q.ts > 600 ||
    !Number.isInteger(q.decimals) || q.decimals < 0 || q.decimals > 18 || BigInt(q.price) <= 0n ||
    !q.ledger || Math.abs(q.ledger - ledger) > 24)) throw Error("Incomplete or unsynchronized capture");
writeFileSync(new URL("../../../eval/risk-snapshot.json", import.meta.url), JSON.stringify(sample, null, 2) + "\n");
console.log({ now, ledger, primary, reference, levels: bids.length });
