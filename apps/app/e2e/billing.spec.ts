import { expect, test } from "@playwright/test";
import { userWithBrand } from "./helpers";

test("créditos: saldo de prueba, paquetes y monto libre", async ({ page }) => {
  await userWithBrand(page);
  await page.goto("/billing/credits");
  await expect(page.getByRole("heading", { name: "Consigue más créditos" })).toBeVisible();
  await expect(page.getByText("Saldo actual: 25 créditos")).toBeVisible();
  await expect(page.getByText("110 créditos")).toBeVisible();

  const slider = page.getByLabel("Monto en dólares");
  await slider.fill("50");
  await expect(page.getByText(/200 créditos por/)).toBeVisible();
});

test("planes: cadencias, motivo y precios sin Stripe deshabilitados", async ({ page }) => {
  await userWithBrand(page);
  await page.goto("/billing/upgrade?reason=brands");
  await expect(page.getByRole("status").first()).toHaveText("Alcanzaste el límite de marcas de tu plan.");
  await expect(page.getByRole("heading", { name: "Starter" })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Mensual" })).toHaveAttribute("aria-checked", "true");
  const yearly = page.getByRole("radio", { name: "Anual" });
  if (await yearly.count()) {
    await yearly.click();
    await expect(yearly).toHaveAttribute("aria-checked", "true");
  }
  await expect(page.getByRole("button", { name: "No disponible" }).first()).toBeDisabled();
});

test("ajustes: sección de créditos muestra saldo y movimientos", async ({ page }) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/socials?settings=credits`);
  const dialog = page.getByRole("dialog", { name: "Configuración" });
  await expect(dialog.getByText("Estás en el periodo de prueba.")).toBeVisible();
  await expect(dialog.getByText("Prueba", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Créditos recibidos")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Ver planes" })).toHaveAttribute("href", /\/billing\/upgrade\?team=/);
});

test("éxito de pago vuelve a la app", async ({ page }) => {
  await userWithBrand(page);
  await page.goto("/billing/success?session_id=cs_test");
  await expect(page.getByRole("heading", { name: "¡Pago recibido!" })).toBeVisible();
});
