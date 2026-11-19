import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** Pruebas unitarias; los e2e de Playwright viven en `e2e/`. */
export default defineConfig({
  resolve: {
    alias: {
      "@/": fileURLToPath(new URL("./src/", import.meta.url)),
      "server-only": fileURLToPath(new URL("./src/test/server-only.ts", import.meta.url)),
    },
  },
  test: { include: ["src/**/*.test.ts"], environment: "node" },
});
