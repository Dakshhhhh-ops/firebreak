// The file that `npx firebreak-check` starts. All the logic is in main.ts.
import { run } from "./main";

// exitCode, not exit(): on Windows, exit() can cut off what was just printed.
process.exitCode = await run(process.argv.slice(2), console.log);
