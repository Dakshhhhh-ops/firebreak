// The event reader of live.ts on hand-made bytes. Offline, needs nothing installed:  node --test eval/real-loans/scval.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { decode } from "./scval.ts";

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const i64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigInt64BE(n); return b; }, u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(n); return b; };
const b64 = (...parts: Buffer[]) => Buffer.concat(parts).toString("base64");
/** The 32 key bytes inside a written address: base32 without the version byte and the checksum. */
const keyOf = (address: string) => {
  const bits = [...address].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  return Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2))).subarray(1, 33);
};

test("simple kinds", () => {
  assert.equal(decode(b64(u32(0), u32(1))), true);
  assert.equal(decode(b64(u32(0), u32(0))), false);
  assert.equal(decode(b64(u32(1))), null);
  assert.equal(decode(b64(u32(3), u32(7))), 7);
  assert.equal(decode(b64(u32(4), u32(0xffffffff))), -1);
  assert.equal(decode(b64(u32(6), i64(-5n))), -5n);
});

test("128-bit numbers keep their sign in the high half", () => {
  assert.equal(decode(b64(u32(10), i64(-1n), u64(2n ** 64n - 3n))), -3n);
  assert.equal(decode(b64(u32(9), u64(1n), u64(2n))), 2n ** 64n + 2n);
});

test("strings and bytes skip their padding", () => {
  assert.equal(decode(b64(u32(15), u32(6), Buffer.from("borrow"), Buffer.alloc(2))), "borrow");
  assert.equal(decode(b64(u32(13), u32(3), Buffer.from([1, 2, 255]), Buffer.alloc(1))), "0102ff");
});

test("lists and maps", () => {
  const sym = (s: string) => Buffer.concat([u32(15), u32(s.length), Buffer.from(s), Buffer.alloc((4 - (s.length % 4)) % 4)]);
  assert.deepEqual(decode(b64(u32(16), u32(1), u32(2), u32(3), u32(1), u32(1))), [1, null]);
  assert.deepEqual(decode(b64(u32(16), u32(0))), []);
  assert.deepEqual(decode(b64(u32(17), u32(1), u32(1), sym("a"), u32(3), u32(9))), { a: 9 });
});

test("addresses get the same checksum as the network's", () => {
  const account = "GD2DXDVUC3RPH5FM7CAYHJZVOSDBSN4LOLKV6YP6KPAENBOOPJMFF6YM";
  assert.equal(decode(b64(u32(18), u32(0), u32(0), keyOf(account))), account);
  const contract = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
  assert.equal(decode(b64(u32(18), u32(1), keyOf(contract))), contract);
});

test("an unknown kind or bytes left over fail", () => {
  assert.throws(() => decode(b64(u32(2))), /kind 2/);
  assert.throws(() => decode(b64(u32(1), u32(0))), /left over/);
});
