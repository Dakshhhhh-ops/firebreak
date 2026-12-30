import { Chain, Keypair, RequestType } from '../packages/sdk/src/index.ts'; // on npm: firebreak-sdk

/** Why the lock refused, by the number it returns: `Why` in contracts/firebreak-door/src/lib.rs. */
const WHY = ['', 'NoRule', 'Abnormal', 'CannotJudge', 'NoSecondSource', 'PoolPriceDiffers', 'EngineFailed'];

/** For an app: the lock answers `Done`, or `Refused` with the first asset whose price didn't pass. Refused is no error: nothing moved. */
export const lockAnswer = (value: unknown) =>
  Array.isArray(value) && value[0] === 'Refused' ? { done: false, asset: value[1] as string, why: WHY[Number(value[2])] } : { done: true };

/** For a liquidator who keeps the debt: the same fill as at the pool, sent to the lock. Ask first, send only a fill the lock lets through. */
export async function fillThroughTheLock(chain: Chain, me: Keypair, lock: string, borrower: string, percent: bigint) {
  const who = me.publicKey();
  const args = { from: who, spender: who, to: who, requests: [{ address: borrower, amount: percent, request_type: RequestType.FillUserLiquidationAuction }] };
  const asked = lockAnswer(await chain.view(lock, 'submit', args, who)); // a dry run: nothing is sent, no fee
  return asked.done ? { ...asked, sent: await chain.invoke(me, lock, 'submit', args) } : asked;
}
