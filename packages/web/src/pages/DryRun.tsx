// The calls that would put the lock on each real pool, asked of mainnet and never sent. scripts/mainnet-dryrun.ts writes them, build-data.mjs copies the newest run.
import dryJson from "../generated/dryrun.json";
import { REPO } from "../lib/numbers";
import { PageHead } from "../PageHead";
import { Table } from "../ui";

export interface DryRow {
  pool: string;
  call: string;
  accepted: string;
  error?: string;
  fee_xlm?: string;
  signatures: string;
  proof: string;
}
export interface Dry {
  ledger: number;
  placeholder: string;
  rows: DryRow[];
}
const CALLS: Record<string, [string, string]> = {
  "upload lock v3": ["Upload the lock's code", "v3"],
  "upload first lock": ["Upload the first lock's code", "firebreak_door.wasm"],
  propose_admin: ["Offer the pool to the lock", "propose_admin"],
  "update_pool, closed": ["Shut loans that skip the lock", "update_pool"],
  transfer_ownership: ["Hand the status admin over", "transfer_ownership"],
};

/** The answer in plain words. `refusedUnchanged`: the pool refuses update_pool with its own settings too. */
export function answer(r: DryRow, refusedUnchanged = false): string {
  if (r.accepted === "yes") return "Yes";
  if (r.accepted !== "no") return "If the admin contract agrees";
  if (r.error?.includes("only set the status")) return "No: its admin only sets the status";
  if (r.error?.includes("nobody can sign")) return "No: nobody can sign";
  const code = r.error?.match(/#(\d+)/)?.[1];
  return code ? `No: error ${code}${refusedUnchanged ? ", even unchanged" : ""}` : `No: ${r.error}`;
}

/** Uploads are the same for every pool: shown once. The check with unchanged settings only explains the row above it. */
export function tableRows(d: Dry): (DryRow & { shown: string; first: boolean })[] {
  const ups = d.rows.filter((r) => r.call.startsWith("upload"));
  const once = ups
    .filter((r, i) => ups.findIndex((u) => u.call === r.call) === i)
    .map((r) => ({ ...r, pool: "Any pool" }));
  const rest = d.rows.filter((r) => !r.call.startsWith("upload") && r.call !== "update_pool, unchanged");
  return [...once, ...rest].map((r, i, all) => ({
    ...r,
    shown: answer(
      r,
      d.rows.some((u) => u.pool === r.pool && u.call === "update_pool, unchanged" && u.accepted === "no"),
    ),
    first: i === 0 || all[i - 1].pool !== r.pool,
  }));
}

export function DryRun({ dry = dryJson as Dry | null }: { dry?: Dry | null }) {
  if (!dry) return <p>The saved dry run is missing.</p>;
  return (
    <div className="run">
      <PageHead tool="dryrun" context="On real mainnet data, read-only">
        <h1>Installing the lock on the two pools that lend today, asked of mainnet</h1>
        <p className="lede">
          Simulated on mainnet at ledger {dry.ledger}. Nothing signed or sent. A yes means mainnet accepts the call and
          what it costs today, not that the owners agree. That loans are then refused is shown on testnet copies.
        </p>
      </PageHead>
      <section aria-labelledby="calls">
        <h2 id="calls">Each call, as the pool's admin</h2>
        <Table label="The install calls on each pool">
          <thead>
            <tr>
              <th>Pool</th>
              <th>Call</th>
              <th>Accepted?</th>
              <th>Fee (XLM)</th>
              <th>Signatures needed</th>
              <th>Proof</th>
            </tr>
          </thead>
          <tbody>
            {tableRows(dry).map((r) => {
              const [words, code] = CALLS[r.call] ?? [r.call, ""];
              return (
                <tr key={r.proof}>
                  <th scope="row">{r.first ? r.pool : ""}</th>
                  <td>
                    {words} {code && <code>{code}</code>}
                  </td>
                  <td>{r.shown}</td>
                  <td>{r.accepted === "no" ? "–" : r.fee_xlm}</td>
                  <td>{r.signatures}</td>
                  <td>
                    <a href={`${REPO}/blob/main/${r.proof}`}>RPC answer</a>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
        <p className="fine">
          Each call is asked alone, from the same ledger, not one after the other. The lock's address in them is a
          stand-in, <code>{dry.placeholder.slice(0, 8)}…</code>, where no contract lives. Where the admin only sets the
          status, the lock goes in through <a href="#/door">the switch</a>, after the status admin is handed over. Each
          answer holds the unsigned transaction, ready for Stellar Lab. Run it again:{" "}
          <code>node scripts/mainnet-dryrun.ts</code>
        </p>
        <p className="fine">
          We also simulated the same calls at 12 other pools on Blend's code and its forks; the results stay private.
        </p>
        <p className="fine">
          <a href={`${REPO}/blob/main/docs/MAINNET-DRYRUN.md`}>What was asked, and the limits</a>
        </p>
      </section>
    </div>
  );
}
