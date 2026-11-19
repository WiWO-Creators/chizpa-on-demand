import { defineConfig } from "vitest/config";

/** Las pruebas codifican imágenes y video con ffmpeg y sharp: bajo `npm run check` compiten por CPU con el resto del monorepo. */
export default defineConfig({
  test: { testTimeout: 30_000 },
});
