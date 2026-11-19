import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { userWithBrand } from "./helpers";

// Requiere el agente (:4000) con AI_PROVIDER=fake. Los posts se siembran en la
// base: nunca se publica en redes reales.

const dbUrl = process.env.E2E_DATABASE_URL;
const DAY_MS = 86_400_000;

test("calendario: sugiere automatizar los posts, envía la plantilla al chat y se descarta", async ({ page }) => {
  test.skip(!dbUrl, "Requiere E2E_DATABASE_URL para sembrar posts programados.");
  const { brandId } = await userWithBrand(page);
  const sql = postgres(dbUrl!, { max: 1 });
  try {
    await page.goto(`/workspace/${brandId}/socials`);
    await expect(page.getByRole("heading", { name: "Calendario" })).toBeVisible();
    const banner = page.getByRole("region", { name: "Automatizar el calendario" });
    await expect(banner).toBeHidden();

    await sql`insert into social_posts (id, brand_id, platform, status, scheduled_at, published_at)
      values (${crypto.randomUUID()}, ${brandId}, 'instagram', 'published', ${new Date(Date.now() - 3 * DAY_MS)}, ${new Date(Date.now() - 3 * DAY_MS)})`;
    await page.reload();
    await expect(banner.getByText("Chizpita llena tu calendario")).toBeVisible();

    await banner.getByRole("button", { name: "Configurar posts semanales" }).click();
    await expect(page.getByText(/Configura una tarea recurrente: cada semana, crea los posts/).first()).toBeVisible();

    await banner.getByRole("button", { name: "Descartar aviso" }).click();
    await expect(banner).toBeHidden();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Calendario" })).toBeVisible();
    await expect(banner).toBeHidden();

    await page.goto(`/workspace/${brandId}/seo`);
    await expect(page.getByRole("region", { name: "Automatizar el calendario" })).toBeHidden();
  } finally {
    await sql.end();
  }
});
