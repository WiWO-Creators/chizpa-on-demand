import { expect, test } from "@playwright/test";
import { userWithBrand } from "./helpers";

// Requiere el agente (:4000) y el worker con AI_PROVIDER=fake.

test("el chat genera una imagen, la deja lista y descuenta créditos", async ({ page }) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/socials`);

  await page.getByPlaceholder("Escríbele a Chizpita…").fill("Crea 1 imagen de un latte de avena");
  await page.keyboard.press("Enter");

  await expect(page.getByText("Crea 1 imagen de un latte de avena")).toBeVisible();
  await expect(page.getByText("Imágenes en camino")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("link", { name: /Imagen 1 Listo/ })).toBeVisible({ timeout: 60_000 });

  await page.getByRole("button", { name: "Menú de cuenta" }).click();
  await expect(page.getByRole("menu")).not.toContainText("25 créditos");
});

test("el chat genera un video y lo muestra listo con su duración", async ({ page }) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/socials`);

  await page.getByPlaceholder("Escríbele a Chizpita…").fill("Crea un video 9:16 de un latte de avena");
  await page.keyboard.press("Enter");

  await expect(page.getByText("Video en camino")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("link", { name: /Video 1 Listo · 9:16 · 5 s/ })).toBeVisible({ timeout: 60_000 });
});

test("el chat arma un carrusel y la Library muestra sus slides", async ({ page }) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/socials`);

  await page.getByPlaceholder("Escríbele a Chizpita…").fill("Crea un carrusel del menú de otoño");
  await page.keyboard.press("Enter");

  await expect(page.getByText("Carrusel en camino")).toBeVisible({ timeout: 30_000 });
  const ready = page.getByRole("link", { name: /Crea un carrusel del menú de otoño Listo · 4:5/ });
  await expect(ready).toBeVisible({ timeout: 60_000 });
  await ready.click();

  const slides = page.getByRole("list", { name: "Carrusel de 3 slides" });
  await expect(slides.getByRole("img")).toHaveCount(3);
  await expect(slides.getByRole("img", { name: "Slide 1 de 3" })).toBeVisible();
});

test("«Crear contenido» arma el pedido con formato, cantidad e idea", async ({ page }) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/socials`);

  await page.getByRole("button", { name: "Crear contenido" }).click();
  const dialog = page.getByRole("dialog", { name: "Crear contenido" });
  await dialog.getByRole("tab", { name: "Email" }).click();
  await expect(dialog.getByRole("button", { name: /Crear imagen/ })).toHaveCount(0);
  await dialog.getByRole("tab", { name: "Todo" }).click();
  await dialog.getByRole("button", { name: /Crear imagen/ }).click();

  const wizard = page.getByRole("dialog", { name: "Crear imagen" });
  await expect(wizard.getByText("Aún no tienes productos con imágenes.")).toBeVisible();
  await wizard.getByRole("tab", { name: "Library" }).click();
  await expect(wizard.getByText("Aún no tienes contenido listo de este tipo en tu Library.")).toBeVisible();
  await wizard.getByRole("button", { name: "Continuar" }).click();
  await wizard.getByRole("button", { name: /Historia/ }).click();
  await wizard.getByRole("button", { name: "2", exact: true }).click();
  await wizard.getByRole("button", { name: "Continuar" }).click();

  await expect(wizard.getByRole("button", { name: "Crear en el chat" })).toBeDisabled();
  await wizard.getByRole("button", { name: "Generar ideas" }).click();
  await wizard.getByRole("button", { name: /Idea 1 de Café Ana/ }).click();
  await wizard.getByRole("button", { name: "Crear en el chat" }).click();

  await expect(wizard).toBeHidden();
  await expect(page.getByText(/Crea 2 imágenes en formato 9:16: Idea 1 de Café Ana/)).toBeVisible();
  await expect(page.getByText("Imágenes en camino")).toBeVisible({ timeout: 30_000 });
});
