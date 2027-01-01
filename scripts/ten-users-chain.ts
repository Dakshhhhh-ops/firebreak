// The test network for ten-users.ts: opens the two pools with new wallets, signs what the users want, and reads the books back.
// No key of ours is used, and none is written down: when a run ends, its wallets are gone.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  Address,
  Asset,
  Chain,
  Keypair,
  Operation,
  PASSPHRASE,
  SimulationError,
  SorobanDataBuilder,
  TESTNET_BID,
  TESTNET_HORIZON,
  TransactionBuilder,
  busy,
  deployOp,
  nativeToScVal,
  onChainError,
  scValToNative,
  sha256,
  stellarAsset,
  xdr,
  type Args,
  type Sent,
} from "../packages/sdk/src/index.ts";
import { ROOT, creationOf, fund, type Allowance } from "./lib.ts";
import { UNIT, WHY, createOp, orderOf, patiently, testFeed, upload } from "./door-lib.ts";
import { CODE, LATER, ownerCalls, type Settings as Opening } from "./new-pool.ts";
import {
  ASSETS,
  BORROW,
  PLEDGE,
  REPAY,
  SUPPLY,
  SYMBOLS,
  WITHDRAW,
  type Asset as Coin,
  type Call,
  type Left,
  type Pair,
  type Position,
  type Request,
  type Reserve,
  type Round,
  type Settings,
  type Side,
  type Source,
  type World,
} from "./ten-users-model.ts";
import { ATTACKER, START, USERS } from "./ten-users-plan.ts";
import type { Landed, Network, Order, Plan, Signed, State } from "./ten-users.ts";

type Transaction = Awaited<ReturnType<Chain["build"]>>;
const FEED = "deployments/wasm/thin_market_oracle.wasm",
  RECEIVER = "deployments/wasm/flash_receiver.wasm",
  SHARES = "deployments/wasm/comet.wasm";
const wasm = (path: string) => readFileSync(join(ROOT, path));
export const doorSha256 = () => sha256(wasm(CODE.door));
const SECONDS = 60; // a transaction that is not on the ledger by then never gets there

const sym = (s: string) => xdr.ScVal.scvSymbol(s),
  addr = (a: string) => new Address(a).toScVal();
const stored = (contract: string, key: xdr.ScVal, durability = xdr.ContractDataDurability.persistent) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({ contract: new Address(contract).toScAddress(), key, durability }),
  );
const named = (contract: string, name: string, of: string) => stored(contract, xdr.ScVal.scvVec([sym(name), addr(of)]));
const auctionOf = (pool: string, who: string) =>
  stored(
    pool,
    xdr.ScVal.scvVec([
      sym("Auction"),
      xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: sym("auct_type"), val: xdr.ScVal.scvU32(0) }),
        new xdr.ScMapEntry({ key: sym("user"), val: addr(who) }),
      ]),
    ]),
    xdr.ContractDataDurability.temporary,
  );

/**
 * The model's answer as the last three digits of the highest fee that a transaction offers. The sender signs it and it costs nothing,
 * so anybody can see on the ledger what was expected before. 000: goes through. 205: Blend's error 1205. 002: the ceiling. 920: refused by the door, reason 2, asset 0.
 */
export function digits(says: string): number {
  const refused = says.match(/^Refused: (\w+) \((\w+)\)$/),
    code = says.match(/^contract #(\d+)$/);
  if (refused)
    return (
      900 +
      10 * WHY.indexOf(refused[1] as (typeof WHY)[number]) +
      SYMBOLS.indexOf(refused[2] as (typeof SYMBOLS)[number])
    );
  return code ? Number(code[1]) % 1000 : 0;
}

/** deployments/ten-users.json: the pools that `try` uses. */
export interface Pairs {
  network: "testnet";
  opened_at: string;
  opened_in_ledger: number;
  door_sha256: string;
  issuer: string;
  contracts: Record<string, string>;
  prices: Record<Source, Pair>;
}

/** The hash of a ledger of the test network. */
export async function ledgerHash(ledger: number): Promise<string> {
  const r = await busy(() => fetch(`${TESTNET_HORIZON}/ledgers/${ledger}`));
  if (!r.ok) throw new Error(`ledger ${ledger}: Horizon says ${r.status}`);
  return ((await r.json()) as { hash: string }).hash;
}

export class Testnet implements Network {
  readonly chain = new Chain();
  readonly users = Object.fromEntries(USERS.map((who) => [who, Keypair.random()])) as Record<string, Keypair>;
  readonly contracts: Record<string, string> = {};
  private owner = Keypair.random();
  private helper = Keypair.random();
  private publisher = Keypair.random();
  /** Each price has its own wallet that pays for it, so all four fit into one ledger. The publisher signs too. */
  private channels = [0, 1, 2, 3].map(() => Keypair.random());
  private tokens: [string, string] = ["", ""];
  private euro = new Asset("sEURC", this.helper.publicKey());
  private sequence = new Map<string, bigint>();
  private allowed = new Map<string, Allowance>();
  private last = 0;
  private settings: Settings;
  constructor(settings: Settings) {
    this.settings = settings;
  }

  async newest() {
    const r = await this.chain.server.getLatestLedger();
    await new Promise((done) => setTimeout(done, 300)); // it is asked in loops
    return { ledger: r.sequence, time: Number(r.closeTime) };
  }

  // ---------------------------------------------------------------- opening
  private send(by: Keypair, op: xdr.Operation, what: string): Promise<Sent> {
    return patiently(() => this.chain.send(by, op, what));
  }
  private invoke(by: Keypair, id: string, fn: string, args: Args = {}): Promise<Sent> {
    return patiently(() => this.chain.invoke(by, id, fn, args));
  }
  private async create(by: Keypair, path: string, args: Args = {}): Promise<string> {
    return String((await this.send(by, createOp(by.publicKey(), wasm(path), randomBytes(32), args), path)).value);
  }
  /** Operations of Stellar itself need no simulation. */
  private async classic(by: Keypair, ops: xdr.Operation[], what: string): Promise<void> {
    await this.chain.deliver(async () => {
      const first = await this.chain.build(by.publicKey(), ops[0]),
        all = TransactionBuilder.cloneFrom(first, { fee: String(TESTNET_BID), networkPassphrase: PASSPHRASE });
      for (const op of ops.slice(1)) all.addOperation(op);
      const tx = all.build();
      tx.sign(by);
      return tx;
    }, what);
  }
  private async put(path: string): Promise<void> {
    const code = wasm(path),
      key = xdr.LedgerKey.fromXDR(Buffer.concat([Buffer.from([0, 0, 0, 7]), Buffer.from(sha256(code), "hex")])); // LedgerKey::ContractCode
    const {
      entries: [found],
      latestLedger,
    } = await this.chain.server.getLedgerEntries(key);
    if ((found?.liveUntilLedgerSeq ?? 0) <= latestLedger)
      await patiently(() => upload(this.chain, this.helper, path, code));
  }

  /** The pool with the door in the order of examples/new-pool.json, and the same one without a door. Returns the world before anybody has done anything. */
  async open(plan: Plan, caps: Pair, say: (s: string) => void): Promise<World> {
    const { chain, helper, owner, publisher, contracts: c } = this,
      key = (k: Keypair) => k.publicKey();
    await chain.assertTestnet();
    const everybody = [owner, helper, publisher, ...this.channels, ...Object.values(this.users)];
    for (let n = 0; n < everybody.length; n += 5)
      await Promise.all(everybody.slice(n, n + 5).map((k) => patiently(() => fund(chain, key(k)))));
    say("wallets have test XLM");
    for (const path of [...Object.values(CODE), FEED, RECEIVER, SHARES]) await this.put(path);
    const dollar = new Asset("sUSDC", key(helper)),
      blend = new Asset("sBLND", key(helper)),
      [xlm, eurc, usdc, blnd] = [Asset.native(), this.euro, dollar, blend].map((a) => a.contractId(PASSPHRASE));
    this.tokens = [xlm, eurc];
    Object.assign(c, { xlm, eurc });

    const money = async () => {
      for (const asset of [this.euro, dollar, blend])
        await this.send(helper, Operation.createStellarAssetContract({ asset }), asset.code);
      const shares = await this.create(helper, SHARES),
        salt = randomBytes(32);
      // As in new-pool.ts, but twice as much for the same 100 shares, so 50 of them insure each pool as well as 100 do there.
      await this.invoke(helper, shares, "init", {
        controller: key(helper),
        tokens: [blnd, usdc],
        weights: [8_000_000n, 2_000_000n],
        balances: [2n * 373_103n * UNIT, 2n * 675n * UNIT],
        swap_fee: 30_000n,
      });
      const backstop = creationOf(
        (await chain.build(key(helper), deployOp(key(helper), "00".repeat(32), salt, []), "0")).toXDR(),
      )!.id;
      c.factory = await this.create(helper, CODE.factory, {
        pool_init_meta: { backstop, blnd_id: blnd, pool_hash: Buffer.from(sha256(wasm(CODE.pool)), "hex") },
      });
      c.fund = String(
        (
          await this.send(
            helper,
            createOp(key(helper), wasm(CODE.fund), salt, {
              backstop_token: shares,
              emitter: key(helper),
              blnd_token: blnd,
              usdc_token: usdc,
              pool_factory: c.factory,
              drop_list: [],
            }),
            "fund",
          )
        ).value,
      );
      if (c.fund !== backstop) throw new Error(`the fund is ${c.fund}, but the factory was told ${backstop}`);
      c.receiver = await this.create(helper, RECEIVER);
    };
    const prices: World["prices"] = { A: [[], []], B: [[], []] };
    const feeds = async () => {
      for (const source of ["A", "B"] as const) {
        const id = (c[`feed ${source}`] = await this.create(publisher, FEED, {
            ...testFeed(key(publisher)),
            resolution: this.settings.resolution,
          })),
          staged = ASSETS.map((i) => plan.real[0][source][i]);
        await this.invoke(publisher, id, "allow_staging", {
          prices: ASSETS.map((i) => ({ asset: this.nameOf(source, i), normal: staged[i], bad: staged[i] })),
        });
        const at = Number((await this.invoke(publisher, id, "stage", { bad: false })).raw.createdAt);
        for (const i of ASSETS)
          prices[source][i] = Array.from({ length: 20 }, (_, n): Round => ({
            price: staged[i],
            ts: at - n * this.settings.resolution,
          }));
        await this.invoke(publisher, id, "allow_staging", { prices: [] }); // from now on only the publisher writes
      }
    };
    const trust = Promise.all(
      Object.values(this.users).map((k) =>
        this.classic(k, [Operation.changeTrust({ asset: this.euro })], "trust sEURC"),
      ),
    );
    await Promise.all([money(), feeds(), trust]);
    await this.classic(
      helper,
      USERS.map((who) =>
        Operation.payment({
          destination: key(this.users[who]),
          asset: this.euro,
          amount: String(START[who][1] / UNIT),
        }),
      ),
      "hand out sEURC",
    );
    say("money and price sources are there");

    const example = JSON.parse(readFileSync(join(ROOT, "examples", "new-pool.json"), "utf8")) as Opening;
    const opening = (name: string): Opening => ({
      ...example,
      owner: key(owner),
      pool_factory: c.factory,
      pool: { ...example.pool, name, oracle: c["feed A"] },
      insurance: { fund: c.fund, from: key(helper), tokens: 50 },
      assets: ASSETS.map((i): Opening["assets"][number] => ({
        reserve: example.assets[i].reserve,
        symbol: SYMBOLS[i],
        token: this.tokens[i],
        second_prices: [{ source: { Sep40: [c["feed B"], { Other: SYMBOLS[i] }] }, max_age: 600 }],
        price_rule: { band_bps: 750, require_ref: this.settings.require_ref },
        hourly_ceiling: Number(caps[i] / UNIT),
      })),
    });
    const locked = opening("ten users locked"),
      made = { ...LATER, salt: randomBytes(32) },
      signer = { owner, anyone: helper, insurer: helper };
    for (const n of ownerCalls(locked, made).keys()) {
      const s = ownerCalls(locked, made)[n]; // asked again each time, because the call before may have made an address
      if (s.call === "upload") continue;
      if (s.call === "create") {
        made[s.on as "engine" | "door"] = await this.create(signer[s.who], CODE[s.on], s.args);
        continue;
      }
      const { value } = await this.invoke(
        signer[s.who],
        { ...made, factory: c.factory, fund: c.fund }[s.on],
        s.call,
        s.args,
      );
      if (s.on === "factory") made.pool = String(value);
    }
    Object.assign(c, { locked: made.pool, door: made.door, engine: made.engine });
    say("the locked pool is open");
    // The same calls without the ones about the engine and the door.
    const plain = { ...LATER, salt: randomBytes(32) },
      opened = opening("ten users open");
    for (const n of ownerCalls(opened, plain).keys()) {
      const s = ownerCalls(opened, plain)[n];
      if (
        s.call === "upload" ||
        s.on === "engine" ||
        (s.on === "door" && s.call !== "set_status") ||
        s.call === "propose_admin"
      )
        continue;
      const { value } = await this.invoke(
        signer[s.who],
        s.on === "door" ? plain.pool : { ...plain, factory: c.factory, fund: c.fund }[s.on],
        s.call,
        s.args,
      );
      if (s.on === "factory") plain.pool = String(value);
    }
    c.open = plain.pool;
    await Promise.all(["flash loans", ATTACKER].map((who) => this.approve(this.users[who])));
    say("both pools are open");
    for (const source of ["A", "B"] as const)
      for (const asset of ASSETS) {
        const now = Math.floor(Date.now() / 1000) + 30;
        this.allowed.set(
          `price ${source} ${asset}`,
          await this.like([
            [this.channels[0].publicKey(), await this.priceOp({ kind: "price", source, asset, price: 1n, ts: now })],
          ]),
        );
      }
    this.last = (await chain.server.getLatestLedger()).sequence + 1; // the first look at the books comes after all of this
    return { ...(await this.state()), caps, prices };
  }
  // ---------------------------------------------------------------- the pair for `try`
  /** Leaves both pools so that anybody can use them without a key of ours: money inside, sEURC for sale, and prices that anybody may set to right or wrong. */
  async stand(a: Pair, b: Pair, factor: number): Promise<Pairs> {
    const { chain, helper, publisher, contracts: c } = this,
      from = helper.publicKey();
    for (const [pool, euros, lumens] of [
      [c.locked, 500_000n, 4_000n],
      [c.open, 50_000n, 1_000n],
    ] as const)
      await this.invoke(helper, pool, "submit", {
        from,
        spender: from,
        to: from,
        requests: [
          { address: c.eurc, amount: euros * UNIT, request_type: SUPPLY },
          { address: c.xlm, amount: lumens * UNIT, request_type: SUPPLY },
        ],
      });
    await this.classic(
      helper,
      [Operation.manageSellOffer({ selling: this.euro, buying: Asset.native(), amount: "100000000", price: "1" })],
      "sell sEURC",
    );
    for (const [source, normal] of [
      ["A", a],
      ["B", b],
    ] as const)
      await this.invoke(publisher, c[`feed ${source}`], "allow_staging", {
        prices: ASSETS.map((i) => ({
          asset: this.nameOf(source, i),
          normal: normal[i],
          bad: source === "A" && i === 0 ? normal[i] * BigInt(factor) : normal[i],
        })),
      });
    return {
      network: "testnet",
      opened_at: new Date().toISOString(),
      door_sha256: doorSha256(),
      issuer: from,
      contracts: { ...c },
      prices: { A: a, B: b },
      opened_in_ledger: (await chain.server.getLatestLedger()).sequence,
    };
  }
  /** Ten new wallets for those pools: money from the faucet, sEURC from the offer that `stand` left. */
  async join(pair: Pairs, caps: Pair): Promise<World> {
    if (pair.door_sha256 !== doorSha256())
      throw new Error("the pools for try have an older door than this repository; ten-users.ts open makes new ones");
    Object.assign(this.contracts, pair.contracts);
    ((this.tokens = [pair.contracts.xlm, pair.contracts.eurc]), (this.euro = new Asset("sEURC", pair.issuer)));
    await this.chain.assertTestnet();
    const prices = {} as World["prices"];
    const staged = async (source: Source, by: Keypair) => {
      const at = Number(
        (await this.invoke(by, this.contracts[`feed ${source}`], "stage", { bad: false })).raw.createdAt,
      );
      prices[source] = ASSETS.map((i) =>
        Array.from({ length: 20 }, (_, n): Round => ({
          price: BigInt(pair.prices[source][i]),
          ts: at - n * this.settings.resolution,
        })),
      ) as [Round[], Round[]];
    };
    await Promise.all([
      patiently(() => fund(this.chain, this.channels[0].publicKey())),
      ...USERS.map(async (who, n) => {
        const k = this.users[who];
        await patiently(() => fund(this.chain, k.publicKey()));
        await this.classic(
          k,
          [
            Operation.changeTrust({ asset: this.euro }),
            Operation.manageBuyOffer({ selling: Asset.native(), buying: this.euro, buyAmount: "300", price: "1" }),
          ],
          "buy sEURC",
        );
        if (n < 2) await staged(n ? "B" : "A", k);
        if (who === "flash loans" || who === ATTACKER) await this.approve(k);
      }),
    ]);
    this.last = (await this.chain.server.getLatestLedger()).sequence + 1;
    return { ...(await this.state()), caps, prices };
  }
  /** A flash loan is paid back by allowance. */
  private async approve(k: Keypair): Promise<void> {
    const until = (await this.chain.server.getLatestLedger()).sequence + 500_000;
    for (const token of this.tokens)
      await this.invoke(k, token, "approve", {
        from: k.publicKey(),
        spender: this.contracts.locked,
        amount: 10n ** 15n,
        live_until_ledger: until,
        expiration_ledger: until,
      });
  }
  /** A call of a log as the network has it. `expected`: its fee ends with the digits of the model's first answer. */
  async lookup(hash: string, says: string, tokens: string[]): Promise<Landed & { expected: boolean }> {
    const sent = await this.chain.lookup(hash),
      { fee } = TransactionBuilder.fromXDR(sent.raw.envelopeXdr, PASSPHRASE);
    return { ...landed(sent, tokens), expected: Number(fee) % 1000 === digits(says) };
  }
  private nameOf = (source: Source, i: Coin) =>
    source === "A" ? stellarAsset(this.tokens[i]) : { tag: "Other", values: [SYMBOLS[i]] };

  // ---------------------------------------------------------------- signing
  private requests = (list: Request[]) =>
    list.map(([request_type, i, amount]) => ({ address: this.tokens[i], amount, request_type }));
  private target(call: Call): { id: string; fn: string; args: Args } {
    const from = this.users[call.who].publicKey(),
      id = call.via === "door" ? this.contracts.door : this.contracts[call.pool],
      requests = this.requests(call.list);
    if (call.liquidate)
      return {
        id,
        fn: "new_auction",
        args: {
          auction_type: 0,
          user: this.users[call.liquidate[0]].publicKey(),
          bid: (call.liquidate[2] ?? []).map((i) => this.tokens[i]),
          lot: (call.liquidate[3] ?? []).map((i) => this.tokens[i]),
          percent: call.liquidate[1],
        },
      };
    if (call.flash)
      return {
        id,
        fn: "flash_loan",
        args: {
          from,
          flash_loan: { asset: this.tokens[call.flash[0]], amount: call.flash[1], contract: this.contracts.receiver },
          requests,
        },
      };
    return { id, fn: "submit", args: { from, spender: from, to: from, requests } };
  }
  /** What the sender agrees to: the call itself, the pool behind the door, and every payment to the pool with its exact amount. */
  private agreed(call: Call, id: string, fn: string, args: xdr.ScVal[]): xdr.SorobanAuthorizationEntry[] {
    if (call.liquidate) return [];
    const node = (
      contract: string,
      functionName: string,
      a: xdr.ScVal[],
      subInvocations: xdr.SorobanAuthorizedInvocation[] = [],
    ) =>
      new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName, args: a }),
        ),
        subInvocations,
      });
    const pool = this.contracts[call.pool],
      who = this.users[call.who].publicKey();
    const paid = call.flash
      ? []
      : ASSETS.flatMap((i) => {
          // a flash loan is settled by allowance
          const sum = call.list
            .filter(([type, asset]) => asset === i && [SUPPLY, PLEDGE, REPAY].includes(type))
            .reduce((n, [, , x]) => n + x, 0n);
          return sum
            ? [node(this.tokens[i], "transfer", [addr(who), addr(pool), nativeToScVal(sum, { type: "i128" })])]
            : [];
        });
    const atPool = node(pool, fn, args, paid);
    return [
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
        rootInvocation: call.via === "door" ? node(id, fn, args, [atPool]) : atPool,
      }),
    ];
  }
  /** Union of what some calls that work read, write and cost, with some room, for calls that a simulation would refuse. */
  private async like(calls: [source: string, op: xdr.Operation][], more: xdr.LedgerKey[] = []): Promise<Allowance> {
    const ro = new Map<string, xdr.LedgerKey>(),
      rw = new Map(more.map((k) => [k.toXDR("base64"), k]));
    let [instructions, read, written, fee] = [0, 0, 0, 0];
    for (const [source, op] of calls) {
      const sim = await patiently(async () =>
          this.chain.simulate(await this.chain.build(source, op, "0"), "a call that works"),
        ),
        { resources: r } = sim.transactionData.build();
      for (const k of sim.transactionData.getReadOnly()) ro.set(k.toXDR("base64"), k);
      for (const k of sim.transactionData.getReadWrite()) rw.set(k.toXDR("base64"), k);
      [instructions, read, written, fee] = [
        Math.max(instructions, Number(r.instructions)),
        Math.max(read, Number(r.diskReadBytes)),
        Math.max(written, Number(r.writeBytes)),
        Math.max(fee, Number(sim.minResourceFee)),
      ];
    }
    for (const k of rw.keys()) ro.delete(k);
    const resourceFee = fee * 2 + 1_000_000;
    return {
      resourceFee,
      data: new SorobanDataBuilder()
        .setFootprint([...ro.values()], [...rw.values()])
        .setResources(Math.ceil(instructions * 1.2) + 2_000_000, read + 5_000, written + 5_000)
        .setResourceFee(String(resourceFee))
        .build(),
    };
  }
  /** Asked once, at the start, when every wallet can still do everything. */
  async ready(): Promise<void> {
    const token = 10_000_000n;
    const both: Request[] = [
      [SUPPLY, 0, token],
      [SUPPLY, 1, token],
      [PLEDGE, 0, 200n * token],
      [PLEDGE, 1, 20n * token],
      [BORROW, 0, token],
      [BORROW, 1, token],
      [REPAY, 0, token / 2n],
      [REPAY, 1, token / 2n],
      [WITHDRAW, 0, token / 2n],
      [WITHDRAW, 1, token / 2n],
    ];
    await Promise.all(
      USERS.map(async (who) => {
        const from = this.users[who].publicKey(),
          op = async (call: Call): Promise<[string, xdr.Operation]> => {
            const { id, fn, args } = this.target(call);
            return [from, await this.chain.callOp(id, fn, args)];
          };
        const calls = [await op({ who, pool: "locked", via: "door", list: both })];
        if (who === "flash loans" || who === ATTACKER)
          for (const i of ASSETS)
            calls.push(
              await op({
                who,
                pool: "locked",
                via: "door",
                list: [
                  [PLEDGE, i ? 0 : 1, token],
                  [REPAY, i, 11n * token],
                ],
                flash: [i, 10n * token],
              }),
            );
        this.allowed.set(`${who} locked`, await this.like(calls, [auctionOf(this.contracts.locked, from)]));
        this.allowed.set(`${who} open`, await this.like([await op({ who, pool: "open", via: "pool", list: both })]));
      }),
    );
  }
  private async priceOp(o: Order & { kind: "price" }): Promise<xdr.Operation> {
    const id = this.contracts[`feed ${o.source}`],
      args = (await this.chain.spec(id)).funcArgsToScVals("set_price", {
        asset: this.nameOf(o.source, o.asset),
        price: o.price,
        timestamp: BigInt(o.ts),
      });
    const rootInvocation = new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({ contractAddress: new Address(id).toScAddress(), functionName: "set_price", args }),
      ),
      subInvocations: [],
    });
    return Operation.invokeContractFunction({
      contract: id,
      function: "set_price",
      args,
      source: this.publisher.publicKey(),
      auth: [
        new xdr.SorobanAuthorizationEntry({
          credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
          rootInvocation,
        }),
      ],
    });
  }
  private async numbered(who: string): Promise<string> {
    if (!this.sequence.has(who))
      this.sequence.set(who, BigInt((await this.chain.server.getAccount(who)).sequenceNumber()));
    return String(this.sequence.get(who));
  }

  async sign(order: Order, ordinary: boolean): Promise<Signed> {
    if (order.kind === "stage") {
      // anybody may. A wallet that is in no count, because the model does not know this fee
      const by = this.channels[0],
        bad = order.newest[0] !== order.older[0];
      return this.signed(
        order,
        await this.chain.prepare(
          by,
          await this.chain.callOp(this.contracts[`feed ${order.source}`], "stage", { bad }),
          "stage",
        ),
      );
    }
    if (order.kind === "ceiling") {
      const tx = await this.chain.prepare(
        this.owner,
        await this.chain.callOp(this.contracts.door, "set_rule", {
          asset: this.tokens[order.asset],
          cap: order.cap,
          max_gap_bps: 100,
        }),
        "set_rule",
      );
      return this.signed(order, tx);
    }
    const by =
        order.kind === "price"
          ? [this.channels[(order.source === "A" ? 0 : 2) + order.asset], this.publisher]
          : [this.users[order.call.who]],
      source = by[0].publicKey(),
      number = await this.numbered(source);
    let op: xdr.Operation, allowance: Allowance;
    if (order.kind === "price")
      [op, allowance] = [await this.priceOp(order), this.allowed.get(`price ${order.source} ${order.asset}`)!];
    else {
      const { id, fn, args } = this.target(order.call),
        scArgs = (await this.chain.spec(id)).funcArgsToScVals(fn, args);
      if (ordinary) {
        op = Operation.invokeContractFunction({ contract: id, function: fn, args: scArgs });
        const bare = await this.chain.build(source, op, number),
          sim = await this.chain.simulate(bare, fn).catch((e: Error) => {
            throw e instanceof SimulationError && e.code !== null ? new Error(`the node says contract #${e.code}`) : e;
          });
        op = Operation.invokeContractFunction({ contract: id, function: fn, args: scArgs, auth: sim.result!.auth });
        allowance = { data: sim.transactionData.build(), resourceFee: Number(sim.minResourceFee) };
      } else {
        op = Operation.invokeContractFunction({
          contract: id,
          function: fn,
          args: scArgs,
          auth: this.agreed(order.call, id, fn, scArgs),
        });
        allowance = this.allowed.get(`${order.call.who} ${order.call.pool}`)!;
        if (order.call.liquidate) {
          const victim = this.users[order.call.liquidate[0]].publicKey(),
            { data, resourceFee } = allowance,
            wide = new SorobanDataBuilder(data),
            theirs = named(this.contracts.locked, "Positions", victim),
            running = auctionOf(this.contracts.locked, victim);
          allowance = {
            resourceFee,
            data: wide.setFootprint([...wide.getReadOnly(), theirs], [...wide.getReadWrite(), running]).build(),
          };
        }
      }
    }
    const says = order.kind === "call" ? digits(order.says) : 0,
      bid = Math.ceil((TESTNET_BID + allowance.resourceFee) / 1000) * 1000 + says; // the builder adds nothing to it
    const bare = await this.chain.build(source, op, number),
      { closeTime } = await this.chain.server.getLatestLedger();
    const tx = TransactionBuilder.cloneFrom(bare, {
      fee: String(bid - allowance.resourceFee),
      networkPassphrase: PASSPHRASE,
      sorobanData: allowance.data,
      timebounds: { minTime: 0, maxTime: Number(closeTime) + SECONDS },
    }).build();
    if (Number(tx.fee) % 1000 !== says) throw new Error(`the fee ${tx.fee} does not carry ${says}`);
    for (const k of by) tx.sign(k);
    return this.signed(order, tx);
  }
  private signed(order: Order, tx: Transaction): Signed {
    return {
      order,
      tx: Buffer.from(tx.hash()).toString("hex"),
      send: async () => {
        let sent: Sent;
        try {
          sent = await this.chain.submit(tx);
        } catch (e) {
          this.sequence.delete(tx.source);
          throw e;
        } // it may or may not have used its number
        this.sequence.set(tx.source, BigInt(tx.sequence));
        this.last = Math.max(this.last, sent.ledger);
        return this.landed(sent);
      },
    };
  }
  private landed(sent: Sent): Landed {
    return landed(sent, this.tokens);
  }

  // ---------------------------------------------------------------- the books
  /** All of it from one ledger, which is not older than the last transaction. */
  async state(): Promise<State> {
    const { contracts: c, tokens, users } = this,
      key = (who: string) => users[who].publicKey(),
      keys: [string, xdr.LedgerKey][] = [];
    for (const who of USERS) {
      keys.push([
        `xlm ${who}`,
        xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: users[who].xdrPublicKey() })),
      ]);
      keys.push([
        `eurc ${who}`,
        xdr.LedgerKey.trustline(
          new xdr.LedgerKeyTrustLine({ accountId: users[who].xdrPublicKey(), asset: this.euro.toTrustLineXDRObject() }),
        ),
      ]);
    }
    for (const side of ["locked", "open"] as const) {
      for (const i of ASSETS)
        keys.push(
          [`${side} reserve ${i}`, named(c[side], "ResData", tokens[i])],
          [`${side} cash ${i}`, named(tokens[i], "Balance", c[side])],
        );
      for (const who of USERS)
        keys.push(
          [`${side} user ${who}`, named(c[side], "Positions", key(who))],
          [`${side} auction ${who}`, auctionOf(c[side], key(who))],
        );
    }
    for (const i of ASSETS)
      keys.push([
        `left ${i}`,
        stored(c.door, xdr.ScVal.scvVec([sym("Left"), addr(tokens[i])]), xdr.ContractDataDurability.temporary),
      ]);
    let answer = await this.chain.server.getLedgerEntries(...keys.map(([, k]) => k));
    while (answer.latestLedger < this.last) {
      await this.newest();
      answer = await this.chain.server.getLedgerEntries(...keys.map(([, k]) => k));
    }
    const found = new Map(answer.entries.map((e) => [e.key.toXDR("base64"), e.val])),
      entry = new Map(keys.map(([name, k]) => [name, found.get(k.toXDR("base64"))]));
    type Entry = { account: { balance: bigint }; trustLine: { balance: bigint }; contractData: { val: xdr.ScVal } };
    const classic = (name: string, kind: "account" | "trustLine") =>
      BigInt((entry.get(name) as unknown as Entry)[kind].balance);
    const data = <T>(name: string): T | undefined => {
      const e = entry.get(name) as unknown as Entry | undefined;
      return e && (scValToNative(e.contractData.val) as T);
    };
    const pool = (side: Side): World["pools"][Side] => {
      const reserve = (i: Coin): Reserve => {
        const r = data<Record<string, bigint>>(`${side} reserve ${i}`)!;
        return {
          b_rate: r.b_rate,
          d_rate: r.d_rate,
          ir_mod: r.ir_mod,
          b_supply: r.b_supply,
          d_supply: r.d_supply,
          credit: r.backstop_credit,
          last: Number(r.last_time),
        };
      };
      const cash = (i: Coin) => data<{ amount: bigint }>(`${side} cash ${i}`)?.amount ?? 0n;
      const positions = USERS.flatMap((who): [string, Position][] => {
        const p = data<Record<"liabilities" | "collateral" | "supply", Record<number, bigint>>>(`${side} user ${who}`),
          of = (m: Record<number, bigint>): Pair => [m[0] ?? 0n, m[1] ?? 0n];
        return p ? [[who, { debt: of(p.liabilities), coll: of(p.collateral), lent: of(p.supply) }]] : [];
      });
      return {
        reserves: [reserve(0), reserve(1)],
        users: Object.fromEntries(positions),
        auctions: USERS.filter((who) => entry.get(`${side} auction ${who}`)),
        cash: [cash(0), cash(1)],
      };
    };
    const left = (i: Coin): Left => {
      const l = data<[bigint, bigint, bigint]>(`left ${i}`);
      return l ? [Number(l[0]), l[1], l[2]] : [0, 0n, 0n];
    };
    return {
      wallets: Object.fromEntries(
        USERS.map((who) => [who, [classic(`xlm ${who}`, "account"), classic(`eurc ${who}`, "trustLine")]]),
      ),
      pools: { locked: pool("locked"), open: pool("open") },
      left: [left(0), left(1)],
    };
  }
}

/** What a transaction came to. `tokens`: the contracts of XLM and sEURC. */
export function landed(sent: Sent, tokens: readonly string[]): Landed {
  const [outcome, asset, why] = Array.isArray(sent.value) ? (sent.value as [string, string?, number?]) : ["Done"];
  const answer = !sent.ok
    ? (onChainError(sent.raw.diagnosticEventsXdr ?? []) ?? "failed")
    : outcome === "Refused"
      ? `Refused: ${WHY[why!]} (${SYMBOLS[tokens.indexOf(asset!)]})`
      : "Done";
  return {
    ledger: sent.ledger,
    place: orderOf(sent),
    time: Number(sent.raw.createdAt),
    answer,
    fee: BigInt(xdr.TransactionResult.fromXDR(sent.raw.resultXdr, "base64").feeCharged),
  };
}
