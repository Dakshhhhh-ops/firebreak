import { Chain, Keypair, RequestType } from '../packages/sdk/src/index.ts'; // on npm: firebreak-sdk

/** Blend's own `submit` arguments: put collateral in, borrow against it. Nothing here knows about the lock. */
export const blendSubmit = (who: string, collateral: string, pledged: bigint, token: string, borrowed: bigint) => ({
  from: who, spender: who, to: who, requests: [
    { address: collateral, amount: pledged, request_type: RequestType.SupplyCollateral },
    { address: token, amount: borrowed, request_type: RequestType.Borrow },
  ],
});
/** The one change: the same arguments go to the lock's address, not the pool's. The lock answers ['Done'] or ['Refused', asset, why]. */
export const submitThroughTheLock = (chain: Chain, me: Keypair, lock: string, args: ReturnType<typeof blendSubmit>) => chain.invoke(me, lock, 'submit', args);
