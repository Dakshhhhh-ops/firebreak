// Asks the contract file away from the page. One worker for each press.
import { byContract, type Question } from "./famous-contract.ts";

const page = self as unknown as { onmessage: (e: MessageEvent<Question>) => void; postMessage: (x: unknown) => void };
page.onmessage = ({ data }) => page.postMessage(byContract(data));
