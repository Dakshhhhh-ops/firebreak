// Asks the contract file away from the page. One worker for each press.
import { byContract, type Question } from "./famous-contract.ts";

onmessage = ({ data }: MessageEvent<Question>) => postMessage(byContract(data));
