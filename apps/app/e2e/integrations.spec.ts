import { expect, test } from "@playwright/test";
import { userWithBrand } from "./helpers";

// Requiere SOCIAL_PROVIDER=fake: las cuentas, páginas y tableros son de demo.

test("integraciones: elegir página de Facebook, organización de LinkedIn y tablero de Pinterest", async ({
  page,
}) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/integrations`);

  // Facebook: al volver del OAuth se abre el selector de página.
  await page.getByRole("button", { name: "Conectar Facebook" }).click();
  const facebook = page.getByRole("dialog", {
    name: "Elige tu página de Facebook",
  });
  await expect(facebook).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/integrations$/);
  await facebook.getByRole("radio", { name: /Página de la tienda/ }).click();
  await facebook.getByRole("button", { name: "Guardar" }).click();
  await expect(
    page.getByText("Listo, publicaremos en Página de la tienda"),
  ).toBeVisible();
  await expect(facebook).toBeHidden();
  await expect(page.getByText("Conectado • Página de la tienda")).toBeVisible();

  // LinkedIn: publica en el perfil personal hasta que se elija una empresa.
  await page.getByRole("button", { name: "Conectar LinkedIn" }).click();
  await expect(page.getByText("Conectado • @demo_linkedin")).toBeVisible({
    timeout: 15_000,
  });
  await page
    .getByRole("button", { name: "Cambiar dónde publicamos en LinkedIn" })
    .click();
  const linkedin = page.getByRole("dialog", {
    name: "¿Dónde publicamos en LinkedIn?",
  });
  await expect(
    linkedin.getByRole("radio", { name: /Mi perfil personal/ }),
  ).toHaveAttribute("aria-checked", "true");
  await linkedin.getByRole("radio", { name: /Empresa demo/ }).click();
  await linkedin.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Conectado • Empresa demo")).toBeVisible();

  // Pinterest: si se cierra el selector, la fila pide elegir el tablero.
  await page.getByRole("button", { name: "Conectar Pinterest" }).click();
  const pinterest = page.getByRole("dialog", {
    name: "Elige un tablero de Pinterest",
  });
  await expect(pinterest).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByText("Falta elegir el tablero")).toBeVisible();
  await page.getByRole("button", { name: "Elegir" }).click();
  await pinterest.getByRole("radio", { name: /Productos/ }).click();
  await pinterest.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Conectado • Productos")).toBeVisible();
});
