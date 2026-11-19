import { expect, test } from "@playwright/test";
import { uploadAsset, userWithBrand } from "./helpers";

// Requiere el bucket local (SeaweedFS).

test("compartir: crea el enlace público, se ve sin sesión y deja de funcionar al revocarlo", async ({ page, browser }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const { brandId } = await userWithBrand(page);
  const assetId = await uploadAsset(page.request, brandId);

  await page.goto(`/workspace/${brandId}/library?asset=${assetId}`);
  const viewer = page.getByRole("dialog", { name: "latte.png" });
  await viewer.getByRole("button", { name: "Compartir enlace" }).click();
  await expect(page.getByText("Enlace público copiado")).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Dejar de compartir" })).toBeVisible();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toMatch(/\/share\/[A-Za-z0-9_-]{24}$/);

  const visitor = await browser.newContext();
  const publicPage = await visitor.newPage();
  await publicPage.goto(url);
  await expect(publicPage.getByRole("heading", { name: "latte.png" })).toBeVisible();
  await expect(publicPage.getByText("Compartido por Café Ana")).toBeVisible();
  await expect(publicPage.getByRole("img", { name: "latte.png" })).toBeVisible();
  await expect(publicPage.getByRole("link", { name: "Crea el tuyo con Chizpa" })).toHaveAttribute("href", "/signup");

  await viewer.getByRole("button", { name: "Dejar de compartir" }).click();
  await expect(viewer.getByRole("button", { name: "Compartir enlace" })).toBeVisible();
  const gone = await publicPage.goto(url);
  expect(gone?.status()).toBe(404);
  await expect(publicPage.getByText("Este enlace ya no está disponible")).toBeVisible();
  await visitor.close();
});

test("compartir: un token inválido responde 404", async ({ browser }) => {
  const visitor = await browser.newContext();
  const response = await (await visitor.newPage()).goto("/share/no-existe");
  expect(response?.status()).toBe(404);
  await visitor.close();
});
