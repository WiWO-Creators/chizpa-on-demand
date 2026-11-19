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
  await panel.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Producto guardado")).toBeVisible();
  await expect(panel).toBeHidden();
  await expect(page.getByText("Latte")).toBeVisible();

  await page.getByLabel("Buscar productos").fill("mocha");
  await expect(page.getByText("Sin resultados para «mocha».")).toBeVisible();
  await page.getByLabel("Buscar productos").fill("lat");
  await page.getByText("Latte").click();

  const editor = page.getByRole("dialog", { name: "Editar producto" });
  await editor.getByRole("button", { name: "Quitar producto" }).click();
  await editor.getByRole("button", { name: "Sí, quitar" }).click();
  await page.getByLabel("Buscar productos").fill("");
  await expect(page.getByText("Aún no hay productos")).toBeVisible();
});

test("competidores: validar, crear, editar y quitar", async ({ page }) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/competitors`);
  await expect(page.getByText("Aún no agregas competidores")).toBeVisible();

  await page.getByRole("button", { name: "Agregar competidor" }).click();
  const panel = page.getByRole("dialog", { name: "Nuevo competidor" });
  await panel.getByLabel("Nombre").fill("Café Altura");
  await panel.getByLabel("Página de Facebook").fill("no es url");
  await panel.getByRole("button", { name: "Guardar" }).click();
  await expect(
    page.getByText("Revisa los datos: dominio, usuario o URL no son válidos."),
  ).toBeVisible();

  await panel.getByLabel("Página de Facebook").fill("");
  await panel.getByLabel("Dominio").fill("https://www.cafealtura.cl/");
  await panel.getByLabel("Usuario de Instagram").fill("@cafealtura");
  await panel.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Competidor guardado")).toBeVisible();
  await expect(page.getByText("@cafealtura")).toBeVisible();

  await page.getByRole("button", { name: /Café Altura/ }).click();
  const editor = page.getByRole("dialog", { name: "Editar competidor" });
  await editor.getByLabel("Nombre").fill("Café Altura Roasters");
  await editor.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Café Altura Roasters")).toBeVisible();

  await page.getByRole("button", { name: /Café Altura Roasters/ }).click();
  await page
    .getByRole("dialog", { name: "Editar competidor" })
    .getByRole("button", { name: "Quitar competidor" })
    .click();
  await expect(page.getByText("Aún no agregas competidores")).toBeVisible();
});
