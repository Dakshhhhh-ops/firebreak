// Reads the values in Stellar's public contract events without a library, so that live.ts runs with node alone. Knows the kinds that price feeds and lending pools use, and fails on any other.
// The layout: https://github.com/stellar/stellar-xdr/blob/curr/Stellar-contract.x
export type Val = bigint | number | string | boolean | null | Val[] | { [key: string]: Val };

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** An address the way people write it: G for an account, C for a contract, with its checksum (CRC-16/XMODEM). */
function address(version: number, key: Buffer): string {
  const body = Buffer.concat([Buffer.from([version << 3]), key]);
  let crc = 0;
  for (const byte of body) for (let bit = 0x80; bit; bit >>= 1) crc = ((crc << 1) ^ (!!(crc & 0x8000) !== !!(byte & bit) ? 0x1021 : 0)) & 0xffff;
  const bits = [...body, crc & 255, crc >> 8].map((b) => b.toString(2).padStart(8, "0")).join("");
  return bits.match(/.{5}/g)!.map((five) => BASE32[parseInt(five, 2)]).join("");
}

export function decode(base64: string): Val {
  const b = Buffer.from(base64, "base64");
  let at = 0;
  const u32 = () => b.readUInt32BE((at += 4) - 4), u64 = () => b.readBigUInt64BE((at += 8) - 8), i64 = () => b.readBigInt64BE((at += 8) - 8);
  const bytes = (n: number) => { const part = b.subarray(at, at + n); at += Math.ceil(n / 4) * 4; return part; };
  const list = <T>(one: () => T): T[] => (u32() ? Array.from({ length: u32() }, one) : []);
  const value = (): Val => {
    const kind = u32();
    switch (kind) {
      case 0: return u32() === 1;
      case 1: return null;
      case 3: return u32();
      case 4: return b.readInt32BE((at += 4) - 4);
      case 5: case 7: case 8: return u64();
      case 6: return i64();
      case 9: return (u64() << 64n) + u64();
      case 10: return (i64() << 64n) + u64();
      case 13: return bytes(u32()).toString("hex");
      case 14: case 15: return bytes(u32()).toString();
      case 16: return list(value);
      case 17: return Object.fromEntries(list(() => [String(value()), value()]));
      case 18: return u32() === 0 ? (u32(), address(6, bytes(32))) : address(2, bytes(32));
      default: throw new Error(`a value of kind ${kind}, which this reader doesn't know`);
    }
  };
  const out = value();
  if (at !== b.length) throw new Error("bytes left over after the value");
  return out;
}
