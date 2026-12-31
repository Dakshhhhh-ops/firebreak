// The file that `npx firebreak-mcp` starts: the server reads stdin and writes stdout.
import { serve } from "./server";

serve(process.stdin, process.stdout);
