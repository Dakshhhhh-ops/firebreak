// Not a check: saves eval/price-board/readings.json, the readings #/price shows at once before it reads each token live.
// Runs only when asked, through the same code as /api/price:   cd packages/web && SAVE_READINGS=1 npx vitest run readings.save
// (Through vitest because the census code needs the web package's modules.)
import { writeFileSync } from "node:fs";
import { test } from "vitest";
import { Chain, MAINNET_RPC_BACKUP } from "../../../census/src/chain";
import { liveTransport } from "../../../census/src/transport";
import { answer } from "../api/price";
import { board, type Row, tokens } from "./board";
import { keyOf, Sources } from "./sources";

test.skipIf(!process.env.SAVE_READINGS)(
  "save the board's readings",
  async () => {
    const list = await tokens(new Sources(new Chain(liveTransport({}, 5, MAINNET_RPC_BACKUP))));
    const get = (async (url: string) => {
      const a = await answer("GET", url, { allowed: () => true });
      return new Response(JSON.stringify(a.body), { status: a.status, headers: a.headers });
    }) as typeof fetch;
    const rows: Row[] = [];
    await board(list, (r) => rows.push(r), get, undefined, 2);
    rows.sort((a, b) => keyOf(a.token).localeCompare(keyOf(b.token)));
    const at = Math.floor(Date.now() / 1000);
    writeFileSync("../../eval/price-board/readings.json", JSON.stringify({ at, rows }) + "\n");
    console.log(
      `${rows.length} tokens: ${rows.filter((r) => r.answer).length} priced, ${rows.filter((r) => !r.answer && !r.error).length} with no feed, ${rows.filter((r) => r.error).length} unread`,
    );
  },
  900_000,
);
