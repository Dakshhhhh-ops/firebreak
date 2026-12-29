// Runs the quick test away from the page, so that the page stays quick. One worker for each question: the page ends it when the visitor changes something.
import { fetchRetry } from "../../../census/src/transport";
import type { DecideCfg } from "./decide";
import { play, type Setup } from "./plan";
import { series } from "./plan-data";
import { gunzip } from "./rule";

export interface Question {
  setups: Setup[];
  policy: DecideCfg;
  rounds: string;
  coll: string;
  debt: string | null;
}

const text = async (url: string) => {
  const r = await fetchRetry(url, undefined, 4);
  if (!r.ok) throw new Error(`${url} answered ${r.status}`);
  return new TextDecoder().decode(await gunzip(await r.arrayBuffer()));
};
onmessage = async ({ data: q }: MessageEvent<Question>) => {
  try {
    const [rounds, coll, debt] = await Promise.all([q.rounds, q.coll, q.debt].map((url) => url && text(url)));
    const asset = series(rounds!, coll!),
      other = debt ? series(rounds!, debt) : null;
    for (const s of q.setups) postMessage({ answer: play(s, q.policy, asset, other) });
  } catch (e) {
    postMessage({ error: (e as Error).message });
  }
};
