import { expect, test, vi } from "vitest";
import { listeners, safeGet, safeRemove, safeSet } from "./store";

const broken = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("full");
  },
  removeItem: () => {
    throw new Error("blocked");
  },
};

test("a storage that throws reads as empty and says it kept nothing", () => {
  expect(safeGet("k", broken)).toBeNull();
  expect(safeSet("k", "v", broken)).toBe(false);
  expect(() => safeRemove("k", broken)).not.toThrow();
  expect(safeSet("k", "v", undefined)).toBe(false);
});

test("a working storage keeps the text", () => {
  const kept = new Map<string, string>();
  const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
  expect(safeSet("k", "v", store)).toBe(true);
  expect(safeGet("k", store)).toBe("v");
  expect(safeGet("other", store)).toBeNull();
});

test("listeners hear every change until they stop", () => {
  const { subscribe, notify } = listeners();
  const f = vi.fn();
  const stop = subscribe(f);
  notify();
  stop();
  notify();
  expect(f).toHaveBeenCalledTimes(1);
});
