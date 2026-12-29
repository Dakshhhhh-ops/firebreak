export const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
