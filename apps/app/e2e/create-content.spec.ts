import { expect, test, type Page } from "@playwright/test";
import { PIXEL_PNG, uploadAsset, userWithBrand } from "./helpers";

// Requiere el agente (:4000) y el worker con AI_PROVIDER=fake.

/**
 * Abre el catálogo y elige un método.
 * @param page Página en el workspace.
 * @param tab Pestaña del catálogo.
 * @param method Título del método.
 */
async function openMethod(page: Page, tab: string, method: string) {
  await page.getByRole("button", { name: "Crear contenido" }).click();
  const menu = page.getByRole("dialog", { name: "Crear contenido" });
  await menu.getByRole("tab", { name: tab }).click();
  await menu.getByRole("button", { name: new RegExp(method) }).click();
  return page.getByRole("dialog", { name: method });
}

test("el catálogo filtra por tipo y todos los métodos están disponibles", async ({ page }) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/socials`);
  await page.getByRole("button", { name: "Crear contenido" }).click();
  const menu = page.getByRole("dialog", { name: "Crear contenido" });
  await menu.getByRole("tab", { name: "Video" }).click();
  await expect(menu.getByRole("button", { name: /AI UGC/ })).toBeEnabled();
  await expect(menu.getByRole("button", { name: /Clonar video/ })).toBeEnabled();
  await expect(menu.getByRole("button", { name: /Crear imagen/ })).toHaveCount(0);
  await expect(menu.getByText("Pronto")).toHaveCount(0);
});

test("primer y último frame: dos imágenes de la Library llegan como transición", async ({ page }) => {
  const { brandId } = await userWithBrand(page);
  const first = await uploadAsset(page.request, brandId);
  const last = await uploadAsset(page.request, brandId);
  await page.goto(`/workspace/${brandId}/socials`);
  const wizard = await openMethod(page, "Video", "Primer y último frame");

  await wizard.getByRole("tab", { name: "Library" }).click();
  const images = wizard.getByRole("button", { name: "latte.png" });
  await images.nth(0).click();
  await expect(wizard.getByRole("button", { name: "Continuar" })).toBeDisabled();
  await images.nth(1).click();
  await wizard.getByRole("button", { name: "Continuar" }).click();
  await wizard.getByRole("button", { name: "Continuar" }).click();
  await wizard.getByRole("button", { name: "Crear en el chat" }).click();

  await expect(wizard).toBeHidden();
  const pair = new RegExp(`imágenes de la Library: (${first}, ${last}|${last}, ${first})`);
  await expect(page.getByText(pair)).toBeVisible();
  await expect(page.getByText(/en camino/)).toBeVisible({ timeout: 30_000 });
});

test("AI UGC: actor, duración y guion llegan al agente", async ({ page }) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/socials`);
  const wizard = await openMethod(page, "Video", "AI UGC");

  await wizard.getByRole("button", { name: /Mateo/ }).click();
  await wizard.getByRole("button", { name: "Continuar" }).click();
  await wizard.getByRole("button", { name: "6 s", exact: true }).click();
  await wizard.getByRole("button", { name: "Continuar" }).click();
  await wizard.getByRole("button", { name: "Continuar" }).click();

  await expect(wizard.getByRole("button", { name: "Crear en el chat" })).toBeDisabled();
  await wizard.getByPlaceholder(/Probé este café/).fill("Este café me cambió las mañanas");
  await wizard.getByRole("button", { name: "Crear en el chat" }).click();

  await expect(wizard).toBeHidden();
  await expect(
    page.getByText('Crea un video AI UGC con el actor mateo, formato 9:16 y 6 s, con este guion: "Este café me cambió las mañanas"'),
  ).toBeVisible();
  await expect(page.getByText(/en camino/)).toBeVisible({ timeout: 30_000 });
});

test("traducir imagen: origen de la Library e idioma", async ({ page }) => {
  const { brandId } = await userWithBrand(page);
  const assetId = await uploadAsset(page.request, brandId);
  await page.goto(`/workspace/${brandId}/socials`);
  const wizard = await openMethod(page, "Imagen", "Traducir imagen");

  await expect(wizard.getByRole("tab", { name: "Productos" })).toHaveCount(0);
  await expect(wizard.getByRole("button", { name: "Continuar" })).toBeDisabled();
  await wizard.getByRole("button", { name: "latte.png" }).click();
  await wizard.getByRole("button", { name: "Continuar" }).click();
  await wizard.getByRole("button", { name: /Inglés/ }).click();
  await wizard.getByRole("button", { name: "Crear en el chat" }).click();

  await expect(page.getByText(`Traduce el contenido ${assetId} al inglés (en).`)).toBeVisible();
  await expect(page.getByText(/en camino/)).toBeVisible({ timeout: 30_000 });
});

test("vitrina de producto: la imagen del producto pasa a ser referencia", async ({ page }) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/products-and-services`);
  await page.getByRole("button", { name: "Agregar nuevo" }).first().click();
  const panel = page.getByRole("dialog", { name: "Nuevo producto" });
  await panel.getByLabel("Nombre", { exact: true }).fill("Latte");
  await panel.getByTestId("product-image-input").setInputFiles({ name: "latte.png", mimeType: "image/png", buffer: PIXEL_PNG });
  await panel.getByRole("button", { name: "Guardar" }).click();
  await expect(panel).toBeHidden();

  const wizard = await openMethod(page, "Imagen", "Vitrina de producto");
  await wizard.getByRole("button", { name: "Latte" }).click();
  await expect(wizard.getByRole("button", { name: "Latte" })).toHaveAttribute("aria-pressed", "true");
  await wizard.getByRole("button", { name: "Continuar" }).click();
  await wizard.getByRole("button", { name: "Continuar" }).click();
  await wizard.getByRole("button", { name: "Crear en el chat" }).click();

  await expect(page.getByText(/muestren el producto en un escenario atractivo, a partir de estas imágenes de la Library \([0-9a-f-]{36}\)\./)).toBeVisible();
  await expect(page.getByText("Imágenes en camino")).toBeVisible({ timeout: 30_000 });

  // La misma imagen reutiliza el asset; una imagen ajena al producto no existe.
  const { products } = (await (await page.request.get(`/api/brands/${brandId}/products`)).json()) as {
    products: { id: string; images: { ref: string }[] }[];
  };
  const [product] = products;
  const url = `/api/brands/${brandId}/products/${product!.id}/reference`;
  const first = await (await page.request.post(url, { data: { ref: product!.images[0]!.ref } })).json();
  const again = await (await page.request.post(url, { data: { ref: product!.images[0]!.ref } })).json();
  expect(again).toEqual(first);
  expect((await page.request.post(url, { data: { ref: "brands/otra/imagen.png" } })).status()).toBe(404);
});
