// Calldata for soroban-governor's `propose`, encoded with the types in the governor's own WASM. Nothing here signs or sends.
import { contract } from "@stellar/stellar-sdk";
import { isContractId } from "./chain.ts";

export interface ProposalStep {
  title: string;
  description: string;
  calls: string;
  action_xdr: string;
}

/** The two votes that hand a Blend v2 pool to a guardian: the pool needs both a proposal and an acceptance. */
export function handOverSteps(o: {
  governorWasm: Uint8Array;
  poolWasm: Uint8Array;
  guardianWasm: Uint8Array;
  pool: string;
  guardian: string;
}): ProposalStep[] {
  if (!isContractId(o.pool) || !isContractId(o.guardian)) throw new Error("pool and guardian must be contract IDs");
  const governor = contract.Spec.fromWasm(o.governorWasm);
  const actionType = governor.getFunc("propose").inputs.find((i) => i.name.toString() === "action")!.type;
  const step = (
    title: string,
    description: string,
    contractId: string,
    wasm: Uint8Array,
    fn: string,
    args: Record<string, unknown>,
  ): ProposalStep => {
    // `auths` is empty: the governor calls the contract itself, which already counts as its authorization.
    const calldata = {
      contract_id: contractId,
      function: fn,
      args: contract.Spec.fromWasm(wasm).funcArgsToScVals(fn, args),
      auths: [],
    };
    const action = governor.nativeToScVal({ tag: "Calldata", values: [calldata] }, actionType);
    return {
      title,
      description,
      calls: `${contractId}.${fn}(${Object.values(args).join(", ")})`,
      action_xdr: action.toXDR("base64"),
    };
  };
  return [
    step(
      "Propose the Firebreak guardian as pool admin",
      "Step 1 of 2. Changes nothing until the guardian accepts.",
      o.pool,
      o.poolWasm,
      "propose_admin",
      { new_admin: o.guardian },
    ),
    step(
      "Accept the pool into the Firebreak guardian",
      "Step 2 of 2. The guardian becomes the pool admin. The DAO keeps every admin function through it, and return_admin is the way out.",
      o.guardian,
      o.guardianWasm,
      "accept_pool_admin",
      { pool: o.pool },
    ),
  ];
}
