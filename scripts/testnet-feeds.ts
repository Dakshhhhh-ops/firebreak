// Which price feeds of others on the test network could the price check for any app use? docs/ANY-APP.md, "Real feeds on the test network".
//   node scripts/testnet-feeds.ts        offline, from eval/testnet-feeds.json
//   node scripts/testnet-feeds.ts read   reads the last 24 hours of the feeds' events again and stores them. Sends nothing, needs no key
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chain, scValToNative, type rpc } from "../packages/sdk/src/index.ts";

const FILE = join(import.meta.dirname, "..", "eval", "testnet-feeds.json"),
  DAY = 86_400,
  MAX_AGE = 600; // tested_rule's, for the feed and for the second source
/** `contract` keeps the prices, `asked` is the one that an app calls. RedStone's knows XLM and not BTC. */
const FEEDS = [
  {
    name: "Reflector, outside prices",
    contract: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
    asked: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
  },
  {
    name: "RedStone",
    contract: "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3",
    asked: "CA7MY6TYNL5Z5H5FYGMN7YWSY3JIZG7LFY3DZ26EEGRBQ2UKTFWHD4ZJ",
  },
  {
    name: "RedStone, demo service",
    contract: "CD4KFB23CQLJ47RIPESVBTQ444R75M6QVEZULWXHHFYYZT7SS2VGXOPW",
    asked: "CD4KFB23CQLJ47RIPESVBTQ444R75M6QVEZULWXHHFYYZT7SS2VGXOPW",
  },
  {
    name: "Chainlink",
    contract: "CAVLZXJDRGOS6UZ7BHYTYW7STQMZIOCUJIVRMT7JE7T5F6JIA3LPAOVW",
    asked: "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4",
  },
];
const CHAINLINK: Record<string, string> = { "017be2f55a000332": "XLM", "01a0b4d920000332": "BTC" };
const ASSETS = ["XLM", "BTC"];
/** The other price feeds of the test network in Stellar's docs that write prices by themselves. */
const LISTED = {
  DIA: "CAEDPEZDRCEJCF73ASC5JGNKCIJDV2QJQSW6DJ6B74MYALBNKCJ5IFP4",
  Band: "CBRV5ZEQSSCQ4FFO64OF46I3UASBVEJNE5C2MCFWVIXL4Z7DMD7PJJMF",
};
/** `prices`: when the ledger with the price closed, and the time that the source gives it. */
interface Saved {
  from: number;
  to: number;
  prices: Record<string, Record<string, [closed: number, ts: number][]>>;
}

/** What one event of a feed wrote. */
async function written(chain: Chain, name: string, e: rpc.Api.EventResponse): Promise<[asset: string, ts: number][]> {
  const topic = e.topic.map((t) => scValToNative(t)),
    value = scValToNative(e.value);
  if (name.startsWith("Reflector"))
    return topic[1] === "update" ? value.update_data.map(([asset]: [string]) => [asset, Number(topic[2]) / 1000]) : [];
  if (name === "Chainlink")
    return topic[0] === "FeedUpdated"
      ? [[CHAINLINK[Buffer.from(topic[1]).toString("hex").slice(0, 16)] ?? "", Number(value.timestamp)]]
      : [];
  // RedStone's events don't name the token, but the entry that the transaction changed does.
  const { resultMetaXdr } = (await chain.server.getTransaction(e.txHash)) as rpc.Api.GetSuccessfulTransactionResponse,
    meta: any = resultMetaXdr;
  return (meta.v4 ?? meta.v3).operations
    .flatMap((o: any) => o.changes)
    .flatMap((c: any) => {
      const d = (c.updated ?? c.created ?? c.restored)?.data?.contractData,
        key = d && scValToNative(d.key);
      return ASSETS.includes(key) ? [[key, Number(scValToNative(d.val).package_timestamp) / 1000]] : [];
    });
}

async function read(): Promise<Saved> {
  const chain = new Chain();
  await chain.assertTestnet();
  const { sequence } = await chain.server.getLatestLedger(),
    to = Math.floor(Date.now() / 1000),
    prices: Saved["prices"] = {};
  for (const { name, contract } of FEEDS) {
    const of = Object.fromEntries(ASSETS.map((a) => [a, new Map<number, number>()]));
    const filters = [{ type: "contract" as const, contractIds: [contract] }],
      limit = 1_000;
    // Some hours more than a day, so that the price before the first one is there too.
    let page = await chain.server.getEvents({ startLedger: sequence - (30 * 3_600) / 5, filters, limit });
    for (;;) {
      for (let i = 0; i < page.events.length; i += 12) {
        const some = page.events.slice(i, i + 12),
          found = await Promise.all(some.map((e) => written(chain, name, e)));
        found.forEach((rows, k) => {
          for (const [asset, ts] of rows)
            if (!of[asset]?.has(ts)) of[asset]?.set(ts, Date.parse(some[k].ledgerClosedAt) / 1000);
        });
      }
      if (Number(BigInt(page.cursor.split("-")[0]) >> 32n) >= sequence) break; // a cursor starts with the ledger, 32 bits further left
      page = await chain.server.getEvents({ cursor: page.cursor, filters, limit });
    }
    prices[name] = Object.fromEntries(
      ASSETS.map((a) => [a, [...of[a]].map(([ts, closed]): [number, number] => [closed, ts])]),
    );
    console.log(name, ASSETS.map((a) => `${a} ${of[a].size}`).join(", "));
  }
  for (const [name, id] of Object.entries(LISTED))
    console.log(name, id, (await chain.wasmHash(id)) ?? "no contract there");
  return { from: to - DAY, to, prices };
}

/** At how many seconds of the day the source's newest price was no older than the rule takes, and its longest silence. */
export function fresh(prices: [closed: number, ts: number][], from: number, to: number) {
  let good = 0,
    silence = 0;
  prices.forEach(([closed, ts], i) => {
    const next = prices[i + 1]?.[0] ?? to;
    good += Math.max(0, Math.min(next, ts + MAX_AGE, to) - Math.max(closed, from));
    if (next > from) silence = Math.max(silence, next - ts);
  });
  return {
    prices: prices.filter(([closed]) => closed >= from).length,
    longest_silence_minutes: Math.round(silence / 60),
    fresh_pct: Number(((100 * good) / (to - from)).toFixed(1)),
  };
}

if (import.meta.main) {
  assert.deepEqual(
    fresh(
      [
        [0, 0],
        [900, 900],
      ],
      0,
      1_000,
    ),
    { prices: 2, longest_silence_minutes: 15, fresh_pct: 70 },
  );
  if (process.argv[2] === "read")
    writeFileSync(
      FILE,
      JSON.stringify(await read())
        .replaceAll(']],"', ']],\n"')
        .replace('"prices":', '\n"prices":') + "\n",
    );
  const { from, to, prices } = JSON.parse(readFileSync(FILE, "utf8")) as Saved,
    iso = (s: number) => new Date(s * 1000).toISOString().slice(0, 16).replace("T", " ");
  console.log(`${iso(from)} to ${iso(to)} UTC. The rule takes no price older than ${MAX_AGE / 60} minutes.`);
  for (const { name, asked } of FEEDS)
    for (const a of ASSETS)
      console.log(`${name.padEnd(26)} ${a}  ${JSON.stringify(fresh(prices[name][a], from, to))}  ${asked}`);
}
