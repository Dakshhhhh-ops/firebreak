// Proves that the rule in $FORWARD_DIR/rule.json (default eval/forward) is older than the first price it is judged on. Run it once, after the push and before the start:
//   node scripts/forward-anchor.ts <commit>
// It checks that GitHub shows this very file at that commit, puts the file's SHA-256 into a Stellar testnet transaction, whose time nobody can choose,
// and writes both to anchor.json next to it. The transaction comes from a new account paid by friendbot, so no key of ours is needed.
import { writeFileSync } from "node:fs";
import { Chain, Keypair, Operation, sha256 } from "../packages/sdk/src/index.ts";
import { DIR, loadRule, read, sha } from "./forward-lib.ts";

const commit = process.argv[2] ?? "",
  { start_utc } = loadRule(),
  digest = sha(read(`${DIR}/rule.json`));
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("give the full hash of the pushed commit");
if (!start_utc || !(Date.parse(start_utc) > Date.now() + 120_000))
  throw new Error(`start_utc is ${start_utc}. It has to be set, and at least two minutes away`);
if (JSON.parse(read(`${DIR}/anchor.json`)).testnet_tx)
  throw new Error("anchor.json already names a transaction. There is only one test");
const shown = await fetch(`https://raw.githubusercontent.com/Dakshhhhh-ops/firebreak/${commit}/${DIR}/rule.json`);
if (!shown.ok || sha256(new Uint8Array(await shown.arrayBuffer())) !== digest)
  throw new Error(`GitHub does not show this rule.json at ${commit} (HTTP ${shown.status})`);

const chain = new Chain(),
  once = Keypair.random();
await chain.assertTestnet();
await chain.server.fundAddress(once.publicKey());
const tx = await chain.build(
  once.publicKey(),
  Operation.manageData({ name: "firebreak forward rule sha256", value: Buffer.from(digest, "hex") }),
);
tx.sign(once);
const sent = await chain.submit(tx);
if (!sent.ok) throw new Error(`transaction ${sent.hash} failed`);
const closed = new Date(Number(sent.raw.createdAt) * 1000).toISOString();
writeFileSync(
  new URL(`../${DIR}/anchor.json`, import.meta.url),
  JSON.stringify(
    {
      what: "Proof that rule.json is older than start_utc. The transaction holds its SHA-256 as the value of a data entry.",
      commit,
      rule_json_sha256: digest,
      testnet_tx: sent.hash,
      testnet_ledger: sent.ledger,
      testnet_ledger_closed_at_utc: closed,
    },
    null,
    2,
  ) + "\n",
);
console.log(
  `${digest}\nin testnet transaction ${sent.hash}, ledger ${sent.ledger}, closed ${closed}\nhttps://stellar.expert/explorer/testnet/tx/${sent.hash}`,
);
if (closed >= new Date(start_utc).toISOString())
  throw new Error("that is not before the start: the test has no proof now");
