import { expect, test } from "@playwright/test";
import { userWithBrand } from "./helpers";

// Requiere el bucket local (SeaweedFS) para las imágenes de productos.

/** PNG de 1×1 píxel válido. */
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test("Brand DNA guarda la identidad y la conserva al recargar", async ({
  page,
}) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/brand-dna`);
  await expect(page.getByRole("heading", { name: "Brand DNA" })).toBeVisible();

  const description = page.getByLabel("Descripción").first();
  await description.fill("Tostadores de café de especialidad en Santiago.");
  await page.getByRole("button", { name: "Guardar" }).first().click();
  await expect(page.getByText("Cambios guardados")).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Descripción").first()).toHaveValue(
    "Tostadores de café de especialidad en Santiago.",
  );
});

test("productos: crear desde el panel, buscar y quitar", async ({ page }) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/products-and-services`);
  await expect(page.getByText("Aún no hay productos")).toBeVisible();

  await page.getByRole("button", { name: "Agregar nuevo" }).first().click();
  const panel = page.getByRole("dialog", { name: "Nuevo producto" });
  await expect(panel).toBeVisible();
  await panel.getByLabel("Nombre", { exact: true }).fill("Latte");
  await panel.getByTestId("product-image-input").setInputFiles({
    name: "latte.png",
    mimeType: "image/png",
    buffer: PIXEL_PNG,
  });
  await expect(
    panel.getByText(
      "Agrega 4 imágenes más para lograr contenido mejor y más variado.",
    ),
  ).toBeVisible();
  await panel.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Producto guardado")).toBeVisible();
  await expect(panel).toBeHidden();
  await expect(page.getByText("Latte")).toBeVisible();
  await expect(page.getByText("Calidad buena")).toBeVisible();

  await page.getByLabel("Buscar productos").fill("mocha");
  await expect(page.getByText("Sin resultados para «mocha».")).toBeVisible();
  await page.getByLabel("Buscar productos").fill("lat");
  await page.getByText("Latte").click();

  // Con cinco imágenes el producto llega a calidad perfecta y suma al score.
  const editor = page.getByRole("dialog", { name: "Editar producto" });
  await editor.getByTestId("product-image-input").setInputFiles(
    [2, 3, 4, 5].map((n) => ({
      name: `latte-${n}.png`,
      mimeType: "image/png",
      buffer: PIXEL_PNG,
    })),
  );
  await expect(
    editor.getByText("Todo se ve bien. Ya está listo."),
  ).toBeVisible();
  await editor.getByRole("button", { name: "Guardar" }).click();
  await expect(editor).toBeHidden();
  await expect(page.getByText("Calidad perfecta")).toBeVisible();
  const dna = await page.request.get(`/api/brands/${brandId}/dna`);
  const body = (await dna.json()) as { signals: { perfectProduct: boolean } };
  expect(body.signals.perfectProduct).toBe(true);

  await page.getByText("Latte").click();
  await editor.getByRole("button", { name: "Quitar producto" }).click();
  await editor.getByRole("button", { name: "Sí, quitar" }).click();
  await page.getByLabel("Buscar productos").fill("");
  await expect(page.getByText("Aún no hay productos")).toBeVisible();
});

// Requiere el agente y el worker con la biblioteca de anuncios falsa.
test("competidores: buscar, guardar, ver sus anuncios, clonar y quitar", async ({
  page,
}) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/competitors`);
  await expect(
    page.getByText("Mira lo que está publicando tu competencia"),
  ).toBeVisible();

  await page.getByRole("button", { name: "Agregar competidores" }).click();
  const panel = page.getByRole("dialog", { name: "Competidores" });
  await expect(panel.getByText("Aún no agregas competidores")).toBeVisible();
  await panel.getByLabel("Buscar anunciantes").fill("Tostadores");
  await panel.getByRole("checkbox", { name: /Tostadores Chile/ }).click();
  await panel.getByRole("checkbox", { name: /Tostadores México/ }).click();
  await panel.getByRole("button", { name: "Guardar 2 competidores" }).click();
  await expect(page.getByText("Competidores guardados")).toBeVisible();
  await expect(panel.getByText("Guardados · 2")).toBeVisible();
  await page.keyboard.press("Escape");

  // El worker lee los anuncios y la galería se actualiza sola.
  await expect(page.getByText(/Activo hace \d+ días/).first()).toBeVisible({
    timeout: 30_000,
  });
  await page
    .getByLabel("Filtrar por competidor")
    .selectOption({ label: "Tostadores Chile" });
  await page
    .getByRole("button", { name: "Clonar el anuncio de Tostadores Chile" })
    .first()
    .click();
  const clone = page.getByRole("dialog", { name: "Tostadores Chile" });
  await expect(clone.getByText("Texto principal")).toBeVisible();
  await clone.getByRole("button", { name: "Clonar visual" }).click();
  await expect(clone).toBeHidden();
  await expect(
    page.getByText(
      "Clona este anuncio de Tostadores Chile y adáptalo a mi marca",
    ),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Agregar competidor", exact: true })
    .click();
  await panel
    .getByRole("button", { name: "Quitar a Tostadores México" })
    .click();
  await expect(panel.getByText("Guardados · 1")).toBeVisible();
});
