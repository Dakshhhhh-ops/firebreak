// What /api/verdict, /api/account, /api/price and /api/status share: the time limit, the headers and the cache.
import type { IncomingMessage, ServerResponse } from "node:http";

export interface Answer {
  status: number;
  body: Record<string, unknown>;
  cache?: boolean;
  headers?: Record<string, string>;
  /** Sent as it is instead of `body` as JSON, with the Content-Type given in `headers`. */
  text?: string;
}

/** Vercel stops the function at 30 s (scripts/build-output.mjs). This leaves time to say so. */
export const DEADLINE_MS = 22_000;
export class Late extends Error {}
export async function inTime<T>(work: Promise<T>, ms = DEADLINE_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, no) => {
        timer = setTimeout(() => no(new Late()), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export const serve =
  (answer: (method: string, url: string) => Promise<Answer>) => async (req: IncomingMessage, res: ServerResponse) => {
    const a = await answer(req.method ?? "GET", req.url ?? "/");
    res.statusCode = a.status;
    const headers: Record<string, string> = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      // Vercel's network keeps a good answer for a minute. A failure is never kept.
      "Cache-Control": a.cache ? "public, max-age=0, s-maxage=60" : "no-store",
      ...a.headers,
    };
    for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    res.end(a.status === 204 || req.method === "HEAD" ? undefined : (a.text ?? JSON.stringify(a.body, null, 2)));
  };
