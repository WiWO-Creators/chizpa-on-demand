import { expect, test } from "@playwright/test";
import { PASSWORD, uniqueEmail, userWithBrand } from "./helpers";

test("referidos: el enlace atribuye el registro de un amigo al equipo que invitó", async ({ page, browser }) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/socials?settings=referrals`);
  await expect(page.getByText("Comparte Chizpa")).toBeVisible();
  await expect(page.getByText("Aún no tienes invitados pendientes")).toBeVisible();
  const link = await page.getByLabel("Tu enlace de referido").inputValue();
  expect(link).toMatch(/\/signup\?ref=[A-Z2-9]{8}$/);
  await expect(page.getByRole("link", { name: "Compartir por WhatsApp" })).toHaveAttribute("href", /^https:\/\/wa\.me\//);

  // Registro por el formulario: con la cookie de referido el navegador envía Origin,
  // que Better Auth exige cuando la petición trae cookies.
  const friend = await browser.newContext();
  const friendPage = await friend.newPage();
  await friendPage.goto(link);
  await friendPage.getByLabel("Nombre").fill("Beto Amigo");
  await friendPage.getByLabel("Email").fill(uniqueEmail("ref"));
  await friendPage.getByLabel("Contraseña").fill(PASSWORD);
  await friendPage.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(friendPage).not.toHaveURL(/\/signup/, { timeout: 15_000 });
  await friend.close();

  await page.reload();
  await expect(page.getByText("1 invitado pendiente")).toBeVisible();
});
