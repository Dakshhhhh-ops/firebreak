/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // packages/census is shared source. It must use this package's copy of the SDK, the only one installed when the site is built.
  resolve: { dedupe: ["@stellar/stellar-sdk"] },
  test: { environment: "node" },
});
