import { expect, test } from "@playwright/test";
import { userWithBrand } from "./helpers";

// Requiere el bucket local (SeaweedFS), el agente (:4000) y el worker para el ZIP.

/** PNG de 1×1 píxel válido. */
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test("la Library sube, favorita, descarga en ZIP, borra y vacía la papelera", async ({
  page,
}) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/library`);

  await expect(
    page.getByRole("heading", { name: "Todos los visuales" }),
  ).toBeVisible();
  await expect(page.getByText("No hay contenido")).toBeVisible();

  await page
    .getByTestId("library-upload-input")
    .setInputFiles({
      name: "latte.png",
      mimeType: "image/png",
      buffer: PIXEL_PNG,
    });
  await expect(page.getByText("Archivo subido")).toBeVisible({
    timeout: 15_000,
  });
  const card = page.getByRole("button", { name: "latte.png", exact: true });
  await expect(card).toBeVisible();

  await card.click();
  const viewer = page.getByRole("dialog", { name: "latte.png" });
  await viewer.getByRole("button", { name: "Agregar a favoritos" }).click();
  await expect(
    viewer.getByRole("button", { name: "Quitar de favoritos" }),
  ).toBeVisible();
  await viewer.getByRole("button", { name: "Cerrar" }).click();

  await page.getByRole("button", { name: "Favoritos", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Favoritos" })).toBeVisible();
  await expect(card).toBeVisible();
  await page.getByRole("button", { name: "Todos", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Todos los visuales" }),
  ).toBeVisible();

  await page.getByRole("checkbox", { name: "Seleccionar latte.png" }).click();
  const toolbar = page.getByRole("toolbar", {
    name: "Acciones sobre la selección",
  });
  await expect(toolbar).toContainText("1 seleccionado");
  const downloadEvent = page.waitForEvent("download", { timeout: 30_000 });
  await toolbar.getByRole("button", { name: "Descargar ZIP" }).click();
  expect((await downloadEvent).suggestedFilename()).toBe("chizpa-library.zip");

  await toolbar.getByRole("button", { name: "Borrar" }).click();
  await toolbar.getByRole("button", { name: "Borrar" }).click();
  await expect(page.getByText("Movido a la papelera")).toBeVisible();
  await expect(card).toBeHidden();

  await page.getByRole("button", { name: "Papelera" }).click();
  await expect(
    page.getByRole("heading", { name: "Eliminados recientemente" }),
  ).toBeVisible();
  await expect(card).toBeVisible();
  await page.getByRole("button", { name: "Vaciar papelera" }).click();
  await page.getByRole("button", { name: "Vaciar ahora" }).click();
  await expect(page.getByText("La papelera está vacía")).toBeVisible();
});
