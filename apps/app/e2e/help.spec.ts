import { expect, test } from "@playwright/test";

test("ayuda: el centro de ayuda es público, busca y abre artículos", async ({ page }) => {
  await page.goto("/ayuda");
  await expect(page).toHaveURL(/\/ayuda$/);
  await expect(page.getByRole("heading", { name: "Centro de ayuda", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Publicar y crecer" })).toBeVisible();

  await page.getByRole("searchbox", { name: "Buscar en la ayuda" }).fill("contraseña de aplicación");
  await page.getByRole("button", { name: "Buscar" }).click();
  await expect(page).toHaveURL(/\?q=/);
  await expect(page.getByRole("heading", { name: "Resultados para «contraseña de aplicación»" })).toBeVisible();
  await page.getByRole("link", { name: /Conectar tu blog/ }).click();

  await expect(page).toHaveURL(/\/ayuda\/conectar-blog$/);
  await expect(page.getByRole("heading", { name: /Conectar tu blog/, level: 1 })).toBeVisible();
  await expect(page.getByText("write_content")).toBeVisible();
  await page.getByRole("link", { name: "Centro de ayuda" }).click();
  await expect(page).toHaveURL(/\/ayuda$/);

  await page.goto("/ayuda?q=zzqxw");
  await expect(page.getByRole("heading", { name: /No encontramos artículos/ })).toBeVisible();
  expect((await page.goto("/ayuda/no-existe"))?.status()).toBe(404);
});
