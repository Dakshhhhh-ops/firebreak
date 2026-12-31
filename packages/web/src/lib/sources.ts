// Reads the price feeds we know on Stellar's main network, finds a second company with a price for the same token, and looks which feeds a contract names. Read only.
import { Contract, nativeToScVal, scValToNative, StrKey, xdr } from "@stellar/stellar-sdk";
import feedsJson from "../../../census/readers/feeds.json";
import type { Chain } from "../../../census/src/chain";
import { assetVal, type FeedAsset } from "../../../census/src/prices";
import { rescale, type Round } from "./decide";
import { isAccount } from "./lookup";
import { judge, type Judged, ROUNDS } from "./price";

export interface Feed {
  address: string;
  operator: string;
  what: string;
}
export const FEEDS = new Map((feedsJson as Feed[]).map((f) => [f.address, f]));
const DEX = "CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M",
  EXCHANGES = "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN",
  CURRENCIES = "CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC";
const REDSTONE = "CBMGLKUQZVSAIL5CPDDAWSUY7MAKXISHMOZEVLMBUWBMFGHRJSR4WYRF";
/** What a feed counts in, where it isn't US dollars. */
const UNIT: Record<string, string> = {
  [DEX]: "USDC",
  CCRVIC2R4W5XZTVBPQR4UNGZAFSVIFDLD64B6RPX2262F36P4ISEE2F7: "USDC",
  CBVKPBQVZEG5OQFAAY3W4ISJ77BK76OWKUWXVEUFK2RMX6LT2Q6E2NA6: "avUSD",
  CDOR3QD27WAAF4TK4MO33TGQXR6RPNANNVLOY277W2XVV6ZVJ6X6X42T: "XLM",
};
export const unitOf = (feed: string) => UNIT[feed] ?? "USD";
/** Tokens that some feeds list by name and others by address, as RedStone lists them. By address, because anybody can give a token these names. */
export const NAMED: Record<string, string> = {
  XLM: "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA",
  USDC: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
  EURC: "CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV",
  PYUSD: "CCCRWH6Q3FNP3I2I57BDLM5AFAT7O6OF6GKQOC6SSJNDAVRZ57SPHGU2",
  USDT0: "CBSJZEIO5C7KC2SF3MKSNXXJSW5G3VTNBX4ATMKUI3B2MR4JKM4R26YF",
  SolvBTC: "CBIJBDNZNF4X35BJ4FFZWCDBSCKOP5NB4PLG4SNENRMLAPYG4P5FM6VN",
  CETES: "CAL6ER2TI6CTRAY6BFXWNWA7WTYXUXTQCHUBCIBU5O6KM3HJFG6Z6VXV",
  USTRY: "CBLV4ATSIWU67CFSQU2NVRKINQIKUZ2ODSZBUJTJ43VJVRSBTZYOPNUR",
  TESOURO: "CD6M4R2322BYCY2LNWM74PEBQAQ63SA3DUJLI3L4225U4ZVCLMSCBCIS",
};

/** `symbol` only if a feed itself uses it as the name. `label` is what the token calls itself, which proves nothing. */
export interface Token {
  symbol: string | null;
  address: string | null;
  label: string;
}
export const isContract = (s: string) => StrKey.isValidContract(s);
const named = (key: string): Token => {
  const symbol = Object.keys(NAMED).find((k) => NAMED[k] === key) ?? (isContract(key) ? null : key);
  return { symbol, address: symbol ? (NAMED[symbol] ?? null) : key, label: symbol ?? key };
};
export const keyOf = (t: Token) => t.symbol ?? t.address!;
const inList = (list: FeedAsset[], t: Token) =>
  list.find(([kind, id]) => (kind === "Other" ? id === t.symbol : id === t.address)) ?? null;

/** One visit's reads. What can't change in a minute is read once. The network's failures throw, so they never look like an answer. */
export class Sources {
  private kept = new Map<string, Promise<unknown>>();
  constructor(readonly c: Chain) {}
  private once<T>(key: string, read: () => Promise<T>): Promise<T> {
    if (!this.kept.has(key))
      this.kept.set(
        key,
        read().catch((e) => {
          this.kept.delete(key);
          throw e;
        }),
      );
    return this.kept.get(key) as Promise<T>;
  }
  /** Null if the feed has no such list. */
  assets(feed: string) {
    return this.once(`assets ${feed}`, async () => {
      const r = await this.c.call(feed, "assets");
      return r.ok && Array.isArray(r.value) ? (r.value as FeedAsset[]) : null;
    });
  }
  private number(feed: string, fn: string) {
    return this.once(`${fn} ${feed}`, async () => {
      const r = await this.c.call(feed, fn);
      return r.ok ? Number(r.value) : null;
    });
  }
  async token(key: string): Promise<Token> {
    const t = named(key);
    if (t.symbol) return t;
    const s = await this.once(`symbol ${key}`, () => this.c.call(key, "symbol"));
    return s.ok ? { ...t, label: String(s.value) } : t;
  }

  /** The feeds with a price for this token, each with its own name for it. RedStone's feeds for one asset have that name in our list. */
  async listing(t: Token): Promise<[Feed, FeedAsset | null][]> {
    const lists = await Promise.all(
      [EXCHANGES, DEX, REDSTONE, CURRENCIES].map(async (f) => {
        const list = await this.assets(f);
        // These four have a list. Without it we must not say that a token isn't on it.
        if (!list) throw new Error(`${FEEDS.get(f)!.operator}'s feed didn't give its list of tokens`);
        return [FEEDS.get(f)!, inList(list, t)] as const;
      }),
    );
    const single = [...FEEDS.values()].find((f) => f.operator === "RedStone" && f.what === t.symbol);
    return [
      ...lists.filter(([, a]) => a).map(([f, a]) => [f, a] as [Feed, FeedAsset]),
      ...(single ? [[single, null] as [Feed, null]] : []),
    ];
  }

  /** Newest first. Null: the feed refused the question. */
  private async read(
    feed: Feed,
    asset: FeedAsset | null,
  ): Promise<{ prices: Round[]; decimals: number; resolution: number } | null> {
    const id = feed.address;
    if (!asset) {
      const [r, decimals] = await Promise.all([
        this.c.call(id, "read_price_and_timestamp"),
        this.number(id, "decimals"),
      ]);
      if (!r.ok || decimals === null) return null;
      const [price, ms] = r.value as [bigint, bigint];
      return { prices: [{ price, ts: Math.floor(Number(ms) / 1000) }], decimals, resolution: 0 };
    }
    const [r, decimals, resolution] = await Promise.all([
      this.c.call(id, "prices", assetVal(asset), nativeToScVal(ROUNDS, { type: "u32" })),
      this.number(id, "decimals"),
      this.number(id, "resolution"),
    ]);
    if (!r.ok || decimals === null || resolution === null) return null;
    const prices = ((r.value ?? []) as { price: bigint; timestamp: bigint }[]).map((x) => ({
      price: BigInt(x.price),
      ts: Number(x.timestamp),
    }));
    return { prices: prices.sort((a, b) => b.ts - a.ts).slice(0, ROUNDS), decimals, resolution };
  }

  /** Judges a token's price at one feed, or at the first one that has it. "no feed": none that we know has a price for it. */
  async check(t: Token, at?: string): Promise<Checked | "no feed"> {
    const all = await this.listing(t);
    const main = at ? await this.at(FEEDS.get(at)!, t) : all[0];
    if (!main) return "no feed";
    const [feed, asset] = main,
      unit = unitOf(feed.address);
    // The issuer's own feed and RedStone pass on the same number for these tokens, so they don't confirm each other.
    const other = unit.startsWith("USD")
      ? all.find(([f]) => f.operator !== feed.operator && !(feed.operator === "Etherfuse" && f.operator === "RedStone"))
      : undefined;
    const [mine, theirs] = await Promise.all([this.read(feed, asset), other ? this.read(...other) : null]);
    // Asked last, so no price above is newer than this ledger by more than the seconds the rule allows.
    const health = (await this.c.t.rpc(this.c.rpcUrl, "getHealth", {})) as {
        latestLedger: number;
        latestLedgerCloseTime?: string;
      },
      now = Number(health.latestLedgerCloseTime);
    if (!now) throw new Error("the server did not say what time it is");
    const second =
      theirs?.prices[0] && mine
        ? { price: rescale(theirs.prices[0].price, theirs.decimals, mine.decimals), ts: theirs.prices[0].ts }
        : null;
    const judged = judge({ prices: mine?.prices ?? [], second, now, resolution: mine?.resolution ?? 0 });
    const first = mine?.prices[0]?.price;
    return {
      token: t,
      feed,
      unit,
      decimals: mine?.decimals ?? 0,
      resolution: mine?.resolution ?? 0,
      prices: mine?.prices ?? [],
      now,
      ledger: health.latestLedger,
      judged: mine ? judged : { ...judged, reason: "The feed didn't answer the question for its last prices." },
      second: other
        ? {
            feed: other[0],
            direct: !!other[1],
            unit: unitOf(other[0].address),
            price: second?.price ?? null,
            ts: second?.ts ?? null,
            age_seconds: second && Math.max(0, now - second.ts),
            apart_pct:
              second && second.price > 0n && first
                ? (Math.abs(Number(first) - Number(second.price)) / Number(second.price)) * 100
                : null,
          }
        : null,
    };
  }
  private async at(feed: Feed, t: Token): Promise<[Feed, FeedAsset | null] | undefined> {
    const list = await this.assets(feed.address);
    if (list) {
      const a = inList(list, t);
      return a ? [feed, a] : undefined;
    }
    return feed.what === t.symbol ? [feed, null] : undefined;
  }
  /** What a feed has prices for: a list, one name, or null if this page can't read it. */
  async offers(feed: Feed): Promise<Token[] | null> {
    const list = await this.assets(feed.address);
    if (list) return list.filter(([kind, id]) => kind === "Other" || isContract(id)).map(([, id]) => named(id));
    return (await this.c.call(feed.address, "read_price_and_timestamp")).ok ? [named(feed.what)] : null;
  }

  /** What contracts keep in their own entries, as text. Contracts that don't exist are missing, tokens of the network itself are null. */
  private async stored(ids: string[]): Promise<Map<string, string | null>> {
    const key = (id: string) => new Contract(id).getFootprint().toXDR("base64"),
      byKey = new Map(ids.map((id) => [key(id), id]));
    const r = (await this.c.t.rpc(this.c.rpcUrl, "getLedgerEntries", { keys: [...byKey.keys()] })) as {
      entries?: { key: string; xdr: string }[];
    };
    return new Map(
      (r.entries ?? []).map((e) => {
        const d = xdr.LedgerEntryData.fromXDR(e.xdr, "base64"),
          val = d.type === "contractData" ? d.contractData.val : null;
        if (val?.type !== "scvContractInstance") throw new Error("The ledger gave no contract instance.");
        const inst = val.instance;
        const text = JSON.stringify(
          (inst.storage ?? []).map((m) => [scValToNative(m.key), scValToNative(m.val)]),
          (_, v) => (typeof v === "bigint" ? String(v) : v instanceof Uint8Array ? null : v),
        );
        return [byKey.get(e.key)!, inst.executable?.type === "contractExecutableStellarAsset" ? null : text];
      }),
    );
  }
  /** Which feeds a contract names in its own entry, or else in the entries of the contracts that it names. */
  async names(id: string): Promise<Names> {
    const own = (await this.stored([id])).get(id);
    if (own === undefined) return { kind: "no contract" };
    if (own === null) return { kind: "token" };
    const direct = feedsIn(own);
    if (direct.length) return { kind: "names", direct: true, found: await this.tokens(direct, own) };
    const next = addresses(own)
      .filter((x) => x !== id)
      .slice(0, 200); // the most that one request takes
    const texts = next.length
      ? [...(await this.stored(next)).values()].filter((x): x is string => !!x && feedsIn(x).length > 0)
      : [];
    return { kind: "names", direct: false, found: await this.tokens(feedsIn(texts.join(" ")), own + texts.join(" ")) };
  }
  private tokens(feeds: Feed[], text: string) {
    const strings = new Set(text.match(/[\w.]+/g));
    return Promise.all(
      feeds.map(async (feed) => {
        const all = await this.offers(feed);
        return {
          feed,
          readable: !!all,
          tokens:
            all?.length === 1
              ? all
              : (all ?? []).filter((t) => (t.address && strings.has(t.address)) || (t.symbol && strings.has(t.symbol))),
        };
      }),
    );
  }
}
export interface Checked {
  token: Token;
  feed: Feed;
  unit: string;
  decimals: number;
  resolution: number;
  prices: Round[];
  now: number;
  ledger: number;
  judged: Judged;
  /** Its price in the decimals of the first feed. Null inside: it has none now. Null itself: we know of no second company. */
  second: {
    feed: Feed;
    /** False for RedStone's feeds for one asset: the contract can't ask them without an adapter. */ direct: boolean;
    unit: string;
    price: bigint | null;
    ts: number | null;
    age_seconds: number | null;
    apart_pct: number | null;
  } | null;
}
export type Names =
  | { kind: "no contract" }
  | { kind: "token" }
  | { kind: "names"; direct: boolean; found: { feed: Feed; readable: boolean; tokens: Token[] }[] };
const addresses = (text: string) => [...new Set(text.match(/\bC[A-Z2-7]{55}\b/g))].filter(isContract);
const feedsIn = (text: string) => addresses(text).flatMap((x) => FEEDS.get(x) ?? []);

export const nameOf = (t: Token) =>
  t.label === "native" ? "XLM" : isContract(t.label) ? `${t.label.slice(0, 4)}…${t.label.slice(-4)}` : t.label;
export const feedName = (f: Feed) => `${f.operator}, ${f.what}`;
const nothing = (title: string, text: string): Result => ({ kind: "nothing", title, text });
/** A contract can name many tokens. Each one takes six requests to a public server. */
const MOST = 6;
/** One price that a contract names. */
interface Row {
  feed: Feed;
  token: Token;
  checked: Checked | null;
}
export type Result =
  | { kind: "price"; checked: Checked }
  | { kind: "feed"; feed: Feed; offers: Token[] | null }
  | { kind: "contract"; id: string; names: Extract<Names, { kind: "names" }>; rows: Row[]; left: number }
  | { kind: "nothing"; title: string; text: string };

/** The one call: text in, everything out. Kind "price" has all that judge() was given, and its answer. It throws only if the network couldn't be read.
 * `asked`: a name, an address, or a token and a feed, as "XLM@C…". */
export async function lookUp(s: Sources, asked: string): Promise<Result> {
  const [what, at] = asked.split("@") as [string, string?],
    known = Object.keys(NAMED).find((k) => k.toUpperCase() === what.toUpperCase());
  if (at && !FEEDS.has(at)) return nothing("We don't know this feed", "It isn't on our list of price feeds.");
  if (isAccount(what))
    return nothing(
      "This is an account, not a contract",
      "Paste the address of a contract, a token or a price feed. It starts with C.",
    );
  if (!isContract(what) && (what.length > 12 || !/^\w+$/.test(what)))
    return nothing(
      "That isn't a name or an address we can read",
      "An address starts with C and has 56 letters and digits. Never paste a secret key, which starts with S.",
    );
  const feed = at ? undefined : FEEDS.get(what);
  if (feed) {
    const offers = await s.offers(feed);
    return offers?.length === 1 ? price1(s, offers[0], what) : { kind: "feed", feed, offers };
  }
  const token = await s.token(known ?? (isContract(what) ? what : what.toUpperCase()));
  const r = await s.check(token, at);
  if (r !== "no feed") return { kind: "price", checked: r };
  if (at) return nothing(`This feed has no price for ${nameOf(token)}`, `${feedName(FEEDS.get(at)!)}.`);
  if (!isContract(what))
    return nothing(
      `We found no feed with a price for "${what}"`,
      "We looked in the lists of Reflector and RedStone. If it is a token on Stellar, paste its address.",
    );

  const names = await s.names(what);
  if (names.kind === "no contract")
    return nothing(
      "There is no contract at this address",
      "We looked on Stellar's main network. It may be on a test network, or asleep: then somebody has to restore it first.",
    );
  if (names.kind !== "names")
    return nothing(
      `We found no feed with a price for ${nameOf(token)}`,
      "We looked in the lists of Reflector and RedStone. An app that needs its price has to get it somewhere else.",
    );
  const pairs = names.found.flatMap((f) => f.tokens.map((token) => ({ feed: f.feed, token })));
  const rows = await Promise.all(
    pairs.slice(0, MOST).map(async (p): Promise<Row> => {
      const token = await s.token(keyOf(p.token)),
        checked = await s.check(token, p.feed.address);
      return { feed: p.feed, token, checked: checked === "no feed" ? null : checked };
    }),
  );
  return { kind: "contract", id: what, names, rows, left: pairs.length - rows.length };
}
async function price1(s: Sources, t: Token, feed: string): Promise<Result> {
  const r = await s.check(t, feed);
  return r === "no feed" ? nothing("This feed has no price now", "") : { kind: "price", checked: r };
}
