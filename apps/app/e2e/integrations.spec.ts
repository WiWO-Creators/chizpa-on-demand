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

// Requiere SITE_OAUTH_PROVIDER=fake: el OAuth vuelve al callback sin salir de la app.
test("integraciones: OAuth de WordPress.com y Shopify con elección de blog", async ({
  page,
}) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/integrations`);

  // WordPress.com: un clic y queda conectado al sitio elegido en el OAuth.
  await page.getByRole("button", { name: "Conectar WordPress" }).click();
  await page
    .getByRole("button", { name: "Conectar con WordPress.com" })
    .click();
  await expect(page.getByText("WordPress quedó conectado.")).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    page.getByText("Conectado • https://demo-chizpa.wordpress.com"),
  ).toBeVisible();

  // Shopify: la tienda demo tiene dos blogs, así que se abre el selector.
  await page.getByRole("button", { name: "Conectar Shopify" }).click();
  await expect(
    page.getByText("Esto reemplaza tu conexión actual con WordPress."),
  ).toBeVisible();
  await page
    .getByPlaceholder("tutienda.myshopify.com")
    .first()
    .fill("demo.myshopify.com");
  await page.getByRole("button", { name: "Conectar con Shopify" }).click();
  const blogs = page.getByRole("dialog", { name: "Elige el blog de Shopify" });
  await expect(blogs).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/integrations$/);
  await page.keyboard.press("Escape");
  await expect(page.getByText("Falta elegir el blog")).toBeVisible();
  await page.getByRole("button", { name: "Elegir" }).click();
  await blogs.getByRole("radio", { name: /Recetas/ }).click();
  await blogs.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Publicaremos en Recetas.")).toBeVisible();
  await expect(page.getByText("Conectado • demo.myshopify.com")).toBeVisible();
});
