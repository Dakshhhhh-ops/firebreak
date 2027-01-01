// Adds up what the lenders of YieldBlox got back on 27 February 2026, from Stellar's public main network. Only reads, needs no install.
//   node scripts/february-repaid.ts
const HORIZON = "https://horizon.stellar.org";
/** The first of the payments. Its sender made all the others, with the same memo. */
const FIRST = "a32cc82a1b5bcc76d50a308196edb1ddd2517d56fcd3ffb16a21efb2c2d3f74f",
  MEMO = "YieldBlox Pool Remediation",
  NEXT_DAY = "2026-02-28";

type Operation = {
  type: string;
  amount: string;
  asset?: string;
  asset_code?: string;
  from?: string;
  source_account: string;
  paging_token: string;
  created_at: string;
  transaction_successful: boolean;
  transaction?: { memo?: string };
};
async function operations(path: string): Promise<Operation[]> {
  const r = await fetch(`${HORIZON}${path}`, { signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`${HORIZON} answered ${r.status}`);
  return (await r.json())._embedded.records;
}

const [first] = await operations(`/transactions/${FIRST}/operations`),
  payer = first.from!,
  found: Operation[] = [];
for (let cursor = String(BigInt(first.paging_token) - 1n); ;) {
  const page = await operations(`/accounts/${payer}/operations?order=asc&limit=200&join=transactions&cursor=${cursor}`);
  // Two of them wait to be picked up, as claimable balances. The rest are plain payments.
  found.push(
    ...page.filter(
      (o) =>
        o.created_at < NEXT_DAY &&
        o.transaction_successful &&
        o.transaction?.memo === MEMO &&
        (o.from ?? o.source_account) === payer &&
        ["payment", "create_claimable_balance"].includes(o.type),
    ),
  );
  if (page.length < 200 || page.at(-1)!.created_at >= NEXT_DAY) break;
  cursor = page.at(-1)!.paging_token;
}
const sums: Record<string, bigint> = {};
for (const o of found) {
  const asset = o.asset_code ?? o.asset?.split(":")[0].replace("native", "XLM") ?? "XLM",
    [whole, part = ""] = o.amount.split(".");
  sums[asset] = (sums[asset] ?? 0n) + BigInt(whole + part.padEnd(7, "0"));
}
console.log(`${found.length} payments by ${payer}, ${found[0].created_at} to ${found.at(-1)!.created_at}`);
for (const [asset, n] of Object.entries(sums))
  console.log(
    `${asset} ${(n / 10_000_000n).toLocaleString("en-US")}.${String((n % 10_000_000n) / 100_000n).padStart(2, "0")}`,
  );
