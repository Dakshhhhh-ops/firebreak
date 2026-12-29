// Everything a visitor can do on this site, in the order that makes sense to a newcomer.
export interface Stop {
  /** The name under which the page reports the result, see finish() in done.ts. */
  id: string;
  /** Key of the page. A stop whose page doesn't exist is not shown. */
  page: string;
  /** What follows the page's key in the address. */
  arg?: string;
  name: string;
  says: string;
  /** What its button needs until the result is there, as we measured it. */
  seconds: number;
  does: string;
  button: string;
}

const SENDS = "Sends test transactions, with pretend money",
  READS = "Only reads, sends nothing",
  HERE = "Runs on your own computer, sends nothing";
/** Fixed v2.1. */
const REAL_POOL = "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO";

/** The guided tour. Four steps, no more: the rest belongs under MORE. */
const TOUR: Stop[] = [
  {
    id: "rob",
    page: "rob",
    name: "Steal from two pools",
    says: "Fake a price and ask two test pools for the same loan. Only one has our lock. See which one pays you.",
    seconds: 30,
    does: SENDS,
    button: "Try to steal",
  },
  {
    id: "beat",
    page: "rob",
    arg: "always",
    name: "Beat our lock",
    says: "Take the lie that works: price sources that have lied all along. Our lock pays you too.",
    seconds: 20,
    does: SENDS,
    button: "Beat it",
  },
  {
    id: "proof",
    page: "proof",
    name: "Check what we claim",
    says: "Your browser asks Stellar's public servers about each of our claims. We can't change the answers.",
    seconds: 55,
    does: READS,
    button: "Check our claims",
  },
  {
    id: "copy",
    page: "copy",
    name: "Attack a copy of a real pool",
    says: "A real lending pool from Stellar's main network, copied into your browser. Fake a price, and see what it pays without our lock and with it.",
    seconds: 5,
    does: HERE,
    button: "Fake a price",
  },
];
const MORE: Stop[] = [
  {
    id: "plan",
    page: "plan",
    name: "Plan a pool",
    says: "Pick the settings of a new pool, and see what a thief gets when its price source lies. Simulated, on real prices.",
    seconds: 5,
    does: HERE,
    button: "Plan one",
  },
  {
    id: "price",
    page: "price",
    arg: "XLM",
    name: "Check a price",
    says: "Pick a token or paste a contract, and see if the price it reads is fit to use now.",
    seconds: 5,
    does: READS,
    button: "Check it",
  },
  {
    id: "open",
    page: "open",
    name: "Open your own pool",
    says: "One press opens a pool of your own with our lock in charge. Then lend, and try to rob it.",
    seconds: 40,
    does: SENDS,
    button: "Open a pool",
  },
  {
    id: "test",
    page: "test",
    name: "Run our tests",
    says: "Your computer attacks the lock with random lies, as fast as it can. You see what it refuses and what gets through.",
    seconds: 30,
    does: HERE,
    button: "Attack the lock",
  },
  {
    id: "limits",
    page: "limits",
    name: "See what gets through",
    says: "The lies that our lock did not stop, each with its proof. Open one.",
    seconds: 5,
    does: READS,
    button: "Show the failures",
  },
  {
    id: "check",
    page: "check",
    arg: REAL_POOL,
    name: "Look into a real pool",
    says: "See who controls a real pool, if our lock would fit it, and what it would not check there.",
    seconds: 30,
    does: READS,
    button: "Open a real pool",
  },
  {
    id: "app",
    page: "app",
    name: "Rob an app",
    says: "Two vaults that lend money, equal but for one line of code. Rob both with the same false price.",
    seconds: 30,
    does: SENDS,
    button: "Rob two vaults",
  },
  {
    id: "famous",
    page: "famous",
    name: "Run a famous theft again",
    says: "The recorded prices of real thefts, sent to the contract that judges prices for our lock. You see which ones it refuses, and where it lets them through.",
    seconds: 5,
    does: HERE,
    button: "Pick a theft",
  },
];
export const stopsOn = (pages: string[]) => TOUR.filter((s) => pages.includes(s.page));
export const moreOn = (pages: string[]) => MORE.filter((s) => pages.includes(s.page));
export const linkTo = (s: Stop) => `#/${s.page}${s.arg ? `/${s.arg}` : ""}`;

export const inWords = (seconds: number) =>
  seconds < 60
    ? `About ${seconds} seconds`
    : seconds < 75
      ? "About a minute"
      : `About ${Math.max(2, Math.round(seconds / 60))} minutes`;
/** The stop that an address belongs to. Two stops can share a page: the one with the same end of the address wins. */
export const stopAt = (stops: Stop[], page: string, arg: string) =>
  stops.find((s) => s.page === page && s.arg === arg) ?? stops.find((s) => s.page === page);
/** Where the tour goes: to the next stop that isn't done. From a page that is no stop, to the first one not done yet. */
export const nextStop = (stops: Stop[], here: Stop | undefined, done: Record<string, unknown>) =>
  stops.slice(here ? stops.indexOf(here) + 1 : 0).find((s) => !done[s.id]);
