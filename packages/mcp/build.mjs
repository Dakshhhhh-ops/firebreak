// Bundles the server into one file, so the package needs nothing installed: node build.mjs writes dist/server.mjs.
import { fileURLToPath } from "node:url";
import { bundle } from "../cli/build.mjs";

await bundle(fileURLToPath(new URL(".", import.meta.url)), "src/bin.ts", "server.mjs");
