import { defineConfig } from "vite";

// packages/census is shared source. It must use this package's copy of the SDK.
export default defineConfig({ resolve: { dedupe: ["@stellar/stellar-sdk"] }, test: { environment: "node" } });
