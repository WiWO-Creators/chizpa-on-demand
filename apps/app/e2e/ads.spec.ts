import { expect, test } from "@playwright/test";
import { uploadAsset, userWithBrand } from "./helpers";

// Requiere el bucket local, el agente (:4000) y el worker con AI_PROVIDER=fake,
// SOCIAL_PROVIDER=fake y ADS_PROVIDER=fake: nunca toca cuentas reales de Meta.

test("ads: conecta Meta, elige la cuenta, lanza una campaña con el asistente y la pausa", async ({ page }) => {
  test.setTimeout(90_000);
  const { brandId } = await userWithBrand(page);
  await uploadAsset(page.request, brandId);

  await page.goto(`/workspace/${brandId}/ads`);
  await expect(page.getByRole("heading", { name: "Conecta Meta para desbloquear Ads" })).toBeVisible();
  await page.getByRole("button", { name: "Conectar Meta Ads" }).click();
  await expect(page.getByText("Meta Ads conectado. Elige tu cuenta publicitaria.")).toBeVisible();

  await expect(page.getByRole("heading", { name: "Elige tu cuenta publicitaria" })).toBeVisible();
  const accounts = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: "Usar esta cuenta" }) });
  await expect(accounts.filter({ hasText: "Cuenta sin facturación" }).getByRole("button")).toBeDisabled();
  await accounts.filter({ hasText: "Cuenta de demo" }).getByRole("button").click();

  await expect(page.getByRole("heading", { name: "Gestor de anuncios" })).toBeVisible();
  await expect(page.getByText("Aún no hay campañas")).toBeVisible();
  await page.getByRole("button", { name: "Crear primera campaña" }).click();

  const panel = page.getByRole("dialog");
  await expect(panel.getByRole("heading", { name: "Estructura de la campaña" })).toBeVisible();
  await panel.getByLabel("Nombre de la campaña").fill("Prueba E2E");
  await panel.getByRole("button", { name: "Continuar" }).click();

  await expect(panel.getByRole("heading", { name: "Elige los creativos" })).toBeVisible();
  await panel.locator("button[aria-pressed]").first().click();
  await expect(panel.getByText("1 de 5")).toBeVisible();
  await panel.getByRole("button", { name: "Continuar" }).click();

  await expect(panel.getByRole("heading", { name: "Textos del anuncio" })).toBeVisible();
  await panel.getByRole("button", { name: "Regenerar" }).first().click();
  await expect(panel.getByLabel("Texto principal")).not.toHaveValue("");
  await panel.getByLabel("Titular").fill("Café de especialidad");
  await panel.getByLabel("URL del sitio").fill("https://cafe.test");
  await panel.getByRole("button", { name: "Aprobar" }).click();

  await expect(panel.getByRole("heading", { name: "Revisar y lanzar" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Lanzar prueba" })).toBeDisabled();
  await panel.getByRole("button", { name: "Ajustar configuración" }).click();
  await expect(panel.getByRole("heading", { name: "Ajustar la campaña" })).toBeVisible();
  await panel.getByRole("button", { name: "Subir presupuesto" }).click();
  await panel.getByRole("checkbox", { name: "Chile" }).check();
  await panel.getByRole("button", { name: "Confirmar cambios" }).click();

  await panel.getByRole("button", { name: "Lanzar prueba" }).click();
  await expect(panel.getByText("¡Campaña lanzada!")).toBeVisible({ timeout: 30_000 });
  await panel.getByRole("button", { name: "Ver campañas" }).click();

  const row = page.getByRole("row", { name: /Prueba E2E/ });
  await expect(row.getByText("Activa")).toBeVisible();
  await row.getByRole("button", { name: "Pausar Prueba E2E" }).click();
  await expect(page.getByText("Pausamos Prueba E2E.")).toBeVisible();
  await expect(row.getByText("Pausada")).toBeVisible();

  await page.getByRole("tab", { name: "Analítica" }).click();
  await expect(page.getByRole("heading", { name: "Estadísticas" })).toBeVisible();
  await expect(page.getByText("Gasto diario").first()).toBeVisible();
});
