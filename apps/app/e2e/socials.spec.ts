import { expect, test } from "@playwright/test";
import { uploadAsset, userWithBrand } from "./helpers";

// Requiere el bucket local (SeaweedFS), el agente (:4000) con AI_PROVIDER=fake
// y SOCIAL_PROVIDER=fake (nunca publica en redes reales).

const DAY_MS = 86_400_000;

test("socials: el agente crea un post, se conecta la red, se aprueba, reprograma, cancela y borra", async ({
  page,
}) => {
  const { brandId } = await userWithBrand(page);
  const assetId = await uploadAsset(page.request, brandId);
  const target = new Date(Date.now() + 2 * DAY_MS);
  target.setUTCHours(15, 0, 0, 0);
  const iso = target.toISOString().replace(".000Z", "Z");

  await page.goto(`/workspace/${brandId}/socials`);
  await expect(page.getByRole("heading", { name: "Calendario" })).toBeVisible();
  if (target.getUTCMonth() !== new Date().getUTCMonth()) {
    await page.getByRole("button", { name: "Mes siguiente" }).click();
  }

  await page
    .getByPlaceholder("Escríbele a Chizpita…")
    .fill(`Programa este post para ${iso} con ${assetId}`);
  await page.keyboard.press("Enter");
  const chip = page.getByRole("button", { name: "Abrir post (Por revisar)" });
  await expect(chip).toBeVisible({ timeout: 30_000 });

  await chip.click();
  const panel = page.getByRole("dialog", { name: "Revisar post" });
  await expect(panel.getByText("Conecta tu cuenta de Instagram")).toBeVisible();
  await panel.getByRole("button", { name: "Aprobar y programar" }).click();
  await expect(
    page.getByText("Conecta la cuenta o el blog antes de programar."),
  ).toBeVisible();

  await panel.getByRole("button", { name: "Editar caption" }).click();
  await panel.getByLabel("Caption").fill("Llegó el latte de temporada");
  await panel.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Caption guardado")).toBeVisible();
  await expect(panel.getByText("Llegó el latte de temporada")).toBeVisible();

  await page.goto(`/workspace/${brandId}/integrations`);
  await page.getByRole("button", { name: "Conectar Instagram" }).click();
  await expect(page.getByText("Instagram quedó conectado.")).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText("Conectado • @demo_instagram")).toBeVisible();
  await expect(page).toHaveURL(/\/integrations$/);

  await page.goto(`/workspace/${brandId}/socials`);
  if (target.getUTCMonth() !== new Date().getUTCMonth()) {
    await page.getByRole("button", { name: "Mes siguiente" }).click();
  }
  await page.getByRole("button", { name: "Abrir post (Por revisar)" }).click();
  await page.getByRole("button", { name: "Aprobar y programar" }).click();
  await expect(page.getByText("Post aprobado y programado")).toBeVisible();
  const scheduled = page.getByRole("dialog", { name: "Post programado" });
  await expect(scheduled).toBeVisible();

  await scheduled.getByRole("button", { name: "Reprogramar" }).click();
  const reschedule = page.getByRole("dialog", { name: "Reprogramar post" });
  await reschedule.getByRole("button", { name: "Hora −" }).click();
  await reschedule
    .getByRole("button", { name: "Confirmar nuevo horario" })
    .click();
  await expect(page.getByText("Nueva fecha guardada")).toBeVisible();

  await scheduled
    .getByRole("button", { name: "Cancelar programación" })
    .click();
  await expect(
    page.getByText("Programación cancelada. El post volvió a revisión."),
  ).toBeVisible();
  const review = page.getByRole("dialog", { name: "Revisar post" });
  await review.getByRole("button", { name: "Borrar post" }).click();
  await review.getByRole("button", { name: "Sí, borrar" }).click();
  await expect(page.getByText("Post borrado")).toBeVisible();
  await expect(page.getByRole("button", { name: /Abrir post/ })).toHaveCount(0);

  await page.goto(`/workspace/${brandId}/integrations`);
  await page.getByRole("button", { name: "Desconectar Instagram" }).click();
  await page.getByRole("button", { name: "Desconectar", exact: true }).click();
  await expect(page.getByText("Instagram quedó desconectado.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Conectar Instagram" }),
  ).toBeVisible();
});
