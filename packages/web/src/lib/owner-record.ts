/**
 * Status changes that the owner of FixedV2.1's admin contract made by hand. Read on Horizon on 24 Dec 2026, from all 177 operations the account then had:
 * https://horizon.stellar.org/accounts/GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4/operations
 * Kept here because reading that list live would cost every visitor about 2.4 MB. The signatures were checked against the account's keys.
 * `after` is the transaction that had stopped new loans before the call: packages/census/demand has the whole history.
 */
export const OWNER_RECORD = {
  pool: "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO",
  read_on: "24 Dec 2026",
  calls: [
    {
      hash: "64c0d59f73b0c8fa428692347022037356cd235a6b2cee3a276a7c64009f0bbe",
      ledger: 65294823,
      at: "2026-11-04T02:42:34Z",
      status: 0,
      signatures: 4,
      after: { hash: "d1664bef35099c2675f845aee5a081cfcb0f98ac7e20b5168d881301aea69daf", at: "2026-11-03T22:33:39Z" },
    },
    {
      hash: "5dd362339f74f52ecbb6415d81a072a7c4c0943127c1a8c77823559ad524bb06",
      ledger: 65408539,
      at: "2026-11-10T16:38:57Z",
      status: 0,
      signatures: 4,
      after: { hash: "bf472fc116975e4a40dfa0af268a74120c372f44134c9ad8a48a519f9b4a2b15", at: "2026-11-10T11:19:57Z" },
    },
  ],
};
