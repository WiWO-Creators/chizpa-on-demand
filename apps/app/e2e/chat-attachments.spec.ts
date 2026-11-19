import { expect, test } from "@playwright/test";
import { PIXEL_PNG, uploadAsset, userWithBrand } from "./helpers";

// Requiere el agente (:4000) y el worker con AI_PROVIDER=fake.

test("el agente pide fotos y el usuario adjunta de la Library y subidas", async ({
  page,
}) => {
  const { brandId } = await userWithBrand(page);
  const libraryId = await uploadAsset(page.request, brandId);
  const thumb = await page.request.get(`/api/assets/${libraryId}/thumbnail`, {
    maxRedirects: 0,
  });
  expect(thumb.status()).toBe(302);
  await page.goto(`/workspace/${brandId}/socials`);

  const composer = page.getByPlaceholder("Escríbele a Chizpita…");
  await composer.fill("Pídeme fotos del producto");
  await page.keyboard.press("Enter");
  await expect(
    page.getByText("Adjunta lo que quieres que use como referencia."),
  ).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Adjuntar", exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "Adjuntar" });
  await dialog.locator("button[aria-pressed]").first().click();
  await dialog
    .getByTestId("chat-attach-input")
    .setInputFiles({
      name: "foto.png",
      mimeType: "image/png",
      buffer: PIXEL_PNG,
    });
  await dialog.getByRole("button", { name: "Adjuntar 2 archivos" }).click();

  const chips = page.getByRole("list", { name: "Adjuntos del mensaje" });
  await expect(chips.getByRole("listitem")).toHaveCount(2);
  await chips
    .getByRole("button", { name: /^Quitar/ })
    .first()
    .click();
  await expect(chips.getByRole("listitem")).toHaveCount(1);

  await composer.fill("Crea una imagen con esto");
  await page.keyboard.press("Enter");
  await expect(chips).toBeHidden();
  await expect(page.getByText("Imágenes en camino")).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page.getByRole("list", { name: "Adjuntos enviados" }).getByRole("listitem"),
  ).toHaveCount(1);
});
