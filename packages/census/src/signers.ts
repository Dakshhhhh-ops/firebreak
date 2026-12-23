// On its own, so the home page can use it without loading the Stellar SDK.
import type { AccountInfo } from './pool.ts';

/** How many keys can sign for an account, and the fewest that reach its medium threshold. null if they never do. */
export function signersNeeded(a: AccountInfo): { signers: number; needed: number } | null {
  if (!a.can_sign) return null;
  const weights = a.signers.map((s) => s.weight).filter((w) => w > 0).sort((x, y) => y - x);
  let needed = 0;
  for (let sum = 0; needed === 0 || sum < a.thresholds!.med; needed++) sum += weights[needed];
  return { signers: weights.length, needed };
}
