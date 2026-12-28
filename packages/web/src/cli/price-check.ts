// The package that our own site serves: npx https://firebreak-stellar.vercel.app/<file> XLM. It asks mainnet itself, not our server.
import { Chain, MAINNET_RPC_BACKUP } from "../../../census/src/chain";
import { liveTransport, type Transport } from "../../../census/src/transport";
import { assetOf, NOTICE, NotListed, type PriceAnswer, priceAnswer, type Word } from "../lib/price-answer";

export const HELP = `Is this price on Stellar's main network fit to use now?

  firebreak-price <asset>...   a token's contract address (C...), or a name such as XLM, USDC, EURC, BTC or EUR
  --json                       one JSON object per line, with the fields of our /api/price

It reads a feed's last prices, five minutes apart, and a second company's price if there is one.
The feeds are Reflector and RedStone.
It asks two public Stellar servers. No key, no account, and nothing is sent to us.

Ends with 0 if our check would let every price through now, 1 if a price jumped or two sources disagree,
and 2 if a price could not be judged or read, or the command was wrong. Only 0 means go on.

${NOTICE}`;

const EXIT: Record<Word, number> = { ok: 0, would_stop: 1, cannot_judge: 2 };
type Line = PriceAnswer | { verdict: "cannot_judge"; reason: string; explanation: string; asset: string };
const plain = (l: Line) => {
  const head = `${l.asset}: ${{ ok: "OK", would_stop: "STOP", cannot_judge: "CAN'T JUDGE" }[l.verdict]}. ${l.explanation}`;
  if (!("price" in l)) return head;
  const s = l.second_source;
  if (l.price === null) return `${head}\n  ${l.feed.name}. ledger ${l.ledger}, ${l.time}`;
  return `${head}\n  now ${l.price} ${l.unit}, ${l.age_seconds} s old. Lowest ${l.low} and highest ${l.high} of the last ${l.feed.prices_read}. ${l.feed.name}.${s?.price ? `\n  second source: ${s.price} ${s.unit}, ${s.age_seconds} s old. ${s.name}.` : ""}\n  ledger ${l.ledger}, ${l.time}`;
};

/** Runs the command and gives its exit code. */
export async function run(
  args: string[],
  print: (line: string) => void,
  o: { transport?: Transport; clock?: () => number } = {},
): Promise<number> {
  if (args.includes("--help") || args.includes("-h")) {
    print(HELP);
    return 0;
  }
  const wrong = args.find((a) => a.startsWith("-") && a !== "--json"),
    assets = args.filter((a) => !a.startsWith("-"));
  if (wrong || !assets.length) {
    print(`${wrong ? `There is no option ${wrong}.` : "Name an asset."}\n\n${HELP}`);
    return 2;
  }
  const words: Word[] = [];
  for (const asset of assets) {
    const cant = (reason: string, explanation: string): Line => ({
        verdict: "cannot_judge",
        reason,
        explanation,
        asset,
      }),
      of = assetOf(asset);
    let line: Line;
    if (!of) line = cant("bad_asset", "This is neither a contract address nor a name of up to 12 letters.");
    else
      try {
        line = await priceAnswer(new Chain(o.transport ?? liveTransport({}, 4, MAINNET_RPC_BACKUP)), of, o.clock);
      } catch (e) {
        line =
          e instanceof NotListed
            ? cant("no_price", "Neither Reflector nor RedStone lists a price for this.")
            : cant("read_failed", "Mainnet could not be read. This says nothing about the price. Try again.");
      }
    words.push(line.verdict);
    print(args.includes("--json") ? JSON.stringify(line) : plain(line));
  }
  return words.includes("would_stop") ? 1 : Math.max(...words.map((w) => EXIT[w]));
}
