// Run through scripts/verify.sh. Compares the records in deployments with this repository, with the saved evidence and with the network.
//   scripts/verify/record.ts     what is checked: every recorded contract and transaction
//   scripts/verify/files.ts      each contract runs a file of ours or of Blend's, and each saved copy is what the record says
//   scripts/verify/lock.ts       the lock at pools of our own, and its version with the worst-price rule
//   scripts/verify/switch.ts     the lock at a pool whose admin can only set the status
//   scripts/verify/stop.ts, twins.ts   the emergency stop
//   scripts/verify/network.ts    all of it, asked again. Left out with --offline
import { checkContracts, checkEvidence } from "./verify/files.ts";
import { checkPairs, checkWorstPrice } from "./verify/lock.ts";
import { askNetwork, listUnasked } from "./verify/network.ts";
import { offline } from "./verify/record.ts";
import { finish } from "./verify/report.ts";
import { checkHandOver, checkLevelFour, checkMainFreeze, checkTriggers } from "./verify/stop.ts";
import { checkSwitches } from "./verify/switch.ts";
import { checkTwins } from "./verify/twins.ts";

await checkContracts();
await checkEvidence();
await checkTriggers();
const freeze = await checkMainFreeze();
await checkLevelFour();
await checkHandOver();
await checkTwins();
await checkPairs();
await checkWorstPrice();
await checkSwitches();
if (offline) listUnasked();
else await askNetwork(freeze);
finish(offline ? " (offline: files and envelopes only, the network was not asked)" : "");
