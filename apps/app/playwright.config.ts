import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

/** E2E contra el servidor de desarrollo con los servicios locales de podman. */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  // next dev compila cada ruta en la primera visita.
  timeout: 90_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL, trace: "retain-on-failure", locale: "es-CL" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: "npm run dev",
        url: `${baseURL}/api/health`,
        reuseExistingServer: true,
        timeout: 120_000,
        // Las pruebas registran usuarios por API sin abrir su bandeja de entrada.
        env: { REQUIRE_EMAIL_VERIFICATION: "false" },
      },
});
