import { expect, type APIRequestContext, test } from "@playwright/test";
import { userWithBrand } from "./helpers";

// Requiere el bucket local (SeaweedFS), el agente (:4000) con AI_PROVIDER=fake
// y SOCIAL_PROVIDER=fake (nunca publica en redes reales).

/** PNG de 1×1 píxel válido. */
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const DAY_MS = 86_400_000;

/**
 * Sube una imagen a la Library por la API y devuelve su id.
 * @param request Contexto autenticado.
 * @param brandId Marca.
 */
async function uploadAsset(
  request: APIRequestContext,
  brandId: string,
): Promise<string> {
  const started = await request.post(`/api/brands/${brandId}/uploads`, {
    data: { fileName: "latte.png", mime: "image/png", size: PIXEL_PNG.length },
  });
  expect(started.ok()).toBeTruthy();
  const { uploadId, uploadUrl } = (await started.json()) as {
    uploadId: string;
    uploadUrl: string;
  };
  const sent = await request.put(uploadUrl, {
    data: PIXEL_PNG,
    headers: { "Content-Type": "image/png" },
  });
  expect(sent.ok()).toBeTruthy();
  const completed = await request.post(`/api/uploads/${uploadId}/complete`);
  expect(completed.ok()).toBeTruthy();
  return ((await completed.json()) as { asset: { id: string } }).asset.id;
}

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
