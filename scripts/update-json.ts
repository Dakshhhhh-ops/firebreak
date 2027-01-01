import { mkdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

/** Single-writer update for local records. Fail on contention instead of replacing
 * another process's edits. An interrupted writer can leave a .lock directory. */
export function updateJson<T extends object>(target: URL | string, change: (data: T) => boolean): T {
  const path = typeof target === "string" ? target : fileURLToPath(target);
  const lock = path + ".lock";
  const tmp = lock + "/new.json";
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  mkdirSync(lock, { mode: 0o700 });
  try {
    let data: T;
    try {
      data = JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      data = {} as T;
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Expected a JSON object");
    if (change(data)) {
      writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600, flag: "wx" });
      renameSync(tmp, path);
    }
    return data;
  } finally {
    try {
      unlinkSync(tmp);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    rmdirSync(lock);
  }
}
