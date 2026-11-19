import { expect, test } from "@playwright/test";
import {
  createBrand,
  signUp,
  uniqueEmail,
  uploadAsset,
  userWithBrand,
} from "./helpers";

test("sin sesión redirige a /login", async ({ page }) => {
  await page.goto("/brands");
  await expect(page).toHaveURL(/\/login\?next=%2Fbrands/);
});

test("shell del workspace: navegación, menú de cuenta y ajustes", async ({
  page,
}) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}`);
  await expect(page).toHaveURL(new RegExp(`/workspace/${brandId}/socials$`));
  await expect(page.getByRole("link", { name: "Socials" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  await page.getByRole("link", { name: "Library" }).click();
  await expect(page.getByRole("heading", { name: "Library" })).toBeVisible();

  await page.getByRole("button", { name: "Más" }).click();
  await page.getByRole("menuitem", { name: "Brand DNA" }).click();
  await expect(page).toHaveURL(/\/brand-dna$/);

  await page.getByRole("button", { name: "Menú de cuenta" }).click();
  await page.getByRole("menuitem", { name: "Configuración" }).click();
  const dialog = page.getByRole("dialog", { name: "Configuración" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("link", { name: "Equipo" }).click();
  await expect(dialog.getByText("Ana Prueba")).toBeVisible();
  await dialog.getByRole("button", { name: "Cerrar" }).click();
  await expect(page).not.toHaveURL(/settings=/);
});

test("ajustes del workspace: racha, nivel, ahorro y heatmap", async ({
  page,
}) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/socials?settings=workspace`);
  const dialog = page.getByRole("dialog", { name: "Configuración" });
  await expect(dialog.getByText("¡Empieza tu racha!")).toBeVisible();
  await expect(dialog.getByText("Inicial")).toBeVisible();

  await uploadAsset(page.request, brandId);
  await page.reload();
  await expect(dialog.getByText("Racha de 1 día")).toBeVisible();
  await expect(dialog.getByText("30 min")).toBeVisible();
  await expect(dialog.getByText(/^20\sUS\$$/)).toBeVisible();
  const year = new Date().getFullYear();
  await expect(
    dialog.getByText(`1 creación en ${year}`, { exact: false }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("img", { name: `Creaciones por día en ${year}` }),
  ).toBeVisible();
});

test("ocultar el chat se recuerda al recargar", async ({ page }) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/socials`);
  await page.getByRole("button", { name: "Ocultar chat" }).click();
  await expect(
    page.getByRole("button", { name: "Mostrar chat" }),
  ).toBeVisible();
  await expect
    .poll(
      async () =>
        (await (await page.request.get("/api/me")).json()).uiState.chatHidden,
    )
    .toBe(true);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Mostrar chat" }),
  ).toBeVisible();
});

test("vista desconocida devuelve 404", async ({ page }) => {
  const { brandId } = await userWithBrand(page);
  const response = await page.goto(`/workspace/${brandId}/nope`);
  expect(response?.status()).toBe(404);
});

test("no se puede abrir el workspace de otro equipo", async ({
  page,
  browser,
}) => {
  const { brandId } = await userWithBrand(page);
  const other = await browser.newContext();
  await signUp(other.request, "Beto", uniqueEmail("beto"));
  await createBrand(other.request, "Beto Shop");
  const otherPage = await other.newPage();
  const response = await otherPage.goto(`/workspace/${brandId}/socials`);
  expect(response?.status()).toBe(404);
  await other.close();
});
