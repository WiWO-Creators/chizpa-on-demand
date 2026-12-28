import { expect, test } from "@playwright/test";
import { userWithBrand } from "./helpers";

// Requiere el agente (:4000) con AI_PROVIDER=fake.

test("encuesta de primeros pasos: aparece tras conversar, guarda nota y comentario y no vuelve", async ({ page }) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/socials`);
  const survey = page.getByRole("region", { name: "Encuesta de primeros pasos" });
  await expect(page.getByText("Cuéntame qué quieres lograr")).toBeVisible();
  await expect(survey).toHaveCount(0);

  await page.getByPlaceholder("Escríbele a Chizpita…").fill("Hola, ¿qué puedes hacer?");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Hola, ¿qué puedes hacer?", { exact: true })).toBeVisible();
  await expect(page.getByPlaceholder("Escríbele a Chizpita…")).toBeEnabled({ timeout: 30_000 });

  await page.getByRole("button", { name: "Chats" }).click();
  await page.getByRole("menuitem", { name: "Nuevo chat" }).click();
  await expect(survey).toBeVisible();
  await survey.getByRole("button", { name: "Calificar los primeros pasos con 4 de 5" }).click();
  await survey.getByLabel("¿Qué podríamos mejorar?").fill("Más plantillas de email");
  await survey.getByRole("button", { name: "Enviar comentario" }).click();
  await expect(survey.getByText("¡Gracias por tu opinión!")).toBeVisible();

  await page.reload();
  await expect(page.getByText("Cuéntame qué quieres lograr")).toBeVisible();
  await expect(survey).toHaveCount(0);
  const saved = await page.request.get("/api/me/surveys/getting-started");
  expect(await saved.json()).toEqual({ pending: false });
});
