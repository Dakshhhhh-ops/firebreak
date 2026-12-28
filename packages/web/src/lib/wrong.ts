// Where we were wrong. `says` stands in `file` word for word: a test looks for it, so that this list can't drift away from the record.
export interface Mistake {
  date: string;
  what: string;
  did: string;
  file: string;
  anchor?: string;
  says: string;
  commit?: string;
}

/** Newest first. The date is the UTC day on which it went into the repository. `commit`: the change itself, where it is on main. */
export const WRONG: Mistake[] = [
  {
    date: "2026-12-28",
    what: "Our lock asked for too few earlier prices.",
    did: "It was content with 9 of 19. After a long gap in the prices, ten false ones were enough to fool it. Our own simulation showed us. Now it asks for 18.",
    file: "docs/WORST-PRICE.md",
    anchor: "rounds-that-are-missing",
    says: "We chose 18 on 28 December, after our own large simulation had shown what 9 means",
  },
  {
    date: "2026-12-28",
    what: "We gave a wrong length for the silence that weakens the lock.",
    did: "We had written more than 21 hours, without trying every length. Measured one by one it is 19 hours and 45 minutes.",
    file: "eval/big-tests/RULES.md",
    says: '"A silence of more than 21 hours" above is wrong. Measured one by one: with 18 earlier prices, 237 missing rounds are enough, 19 hours and 45 minutes.',
  },
  {
    date: "2026-12-28",
    what: "One of our outside checks was blind to the new rule.",
    did: "The tool passed the lock without having read the rule, because it reads only what is built. Now it reads the lock twice, with the rule and without.",
    file: "docs/OUTSIDE-CHECKS.md",
    says: "Scout passed the new lock without having read its new rule",
  },
  {
    date: "2026-12-28",
    what: "We changed the lock's rule after we had seen a first result.",
    did: "At first it refused 7 of 158 real requests. The changed one refuses 6. The plan says when we changed it, and why.",
    file: "eval/worst-price/RULES.md",
    says: "it refused 7 of 158 requests",
  },
  {
    date: "2026-12-28",
    what: "Our plan for counting old attacks misread three of them.",
    did: "We kept the planned count, which is the lower one, and show the second beside it.",
    file: "eval/worst-price/RULES.md",
    says: "The definition in part 3 doesn't work in three cases",
  },
  {
    date: "2026-12-28",
    what: "We published two test rounds of this site as passed. They had failed.",
    did: "Our check only asked if some text had changed. It now waits for the next picture, and we made the other checks stricter too.",
    file: "scripts/ten-visitors/README.md",
    says: "as passed. That was wrong.",
    commit: "5ec51a1",
  },
  {
    date: "2026-12-27",
    what: "The earlier lock trusted two price sources that agree. Both can lie.",
    did: "Then it lent $9,857 of test money against security worth $162. The current lock is our answer. It stops a sudden lie, not a lasting one.",
    file: "SECURITY.md",
    anchor: "the-lock",
    says: "the lock paid $9,857 that way, against collateral worth $162",
    commit: "56c6a7c",
  },
  {
    date: "2026-12-27",
    what: "One wrong price source could cost a borrower everything.",
    did: "It kept them from ending the forced sale of their security, until that was gone for nothing. Now they can end it at any price.",
    file: "SECURITY.md",
    anchor: "the-lock",
    says: "One wrong price source could keep a borrower from ending a liquidation",
    commit: "5deebc7",
  },
  {
    date: "2026-12-27",
    what: "Our limit per hour had a hole.",
    did: "A debt taken over from somebody else didn't count. Now it counts like a loan.",
    file: "SECURITY.md",
    anchor: "the-lock",
    says: "A debt taken over from a liquidation didn't count against the lock's limit per hour",
    commit: "acb800a",
  },
  {
    date: "2026-12-27",
    what: "We told the story of the February theft wrongly.",
    did: "We had written that the owners needed about seven days to change anything. In fact new loans stopped 71 minutes after the last stolen one. We corrected it.",
    file: "docs/DETAILS.md",
    says: "New borrowing stopped 71 minutes after the last loan",
    commit: "0db7c46",
  },
  {
    date: "2026-12-23",
    what: "Our first idea was too slow.",
    did: "It was an emergency stop. In a race against a prepared thief it lost 26 of 40 times. Now there is a lock, which checks the price inside each loan.",
    file: "docs/HOW-TO-BEAT-FIREBREAK.md",
    anchor: "get-the-loan-before-the-stop",
    says: "the attacker won 26 of 40 races",
    commit: "6fd7a0f",
  },
  {
    date: "2026-12-22",
    what: "One price source, listed twice, counted as two that agree.",
    did: "Our own review found it. The contract now refuses a list with the same source twice.",
    file: "SECURITY.md",
    anchor: "review-round-2",
    says: "Listing the same reference twice made one source count as two that agree",
    commit: "a5bf82d",
  },
];
