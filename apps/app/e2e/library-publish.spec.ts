import { expect, test } from "@playwright/test";
import { uploadAsset, userWithBrand } from "./helpers";

// Requiere el bucket local. Publicar solo deja posts en revisión o un borrador
// de campaña: no publica ni lanza nada.

test("publicar desde la Library: post en revisión y borrador de ads", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { brandId } = await userWithBrand(page);
  const first = await uploadAsset(page.request, brandId);
  const second = await uploadAsset(page.request, brandId);

  await page.goto(`/workspace/${brandId}/library?asset=${first}`);
  const viewer = page.getByRole("dialog", { name: "latte.png" });
  await viewer.getByRole("button", { name: "Publicar" }).click();

  const publish = page.getByRole("dialog", { name: "Elige cómo publicar" });
  await publish.getByRole("button", { name: /Publicar en redes/ }).click();
  await expect(
    publish.getByRole("button", { name: /Instagram/, pressed: true }),
  ).toBeVisible();
  await expect(publish.getByRole("button", { name: /YouTube/ })).toBeDisabled();
  await publish.getByRole("button", { name: /LinkedIn/ }).click();
  await expect(publish.getByLabel("Formato")).toHaveValue("feed");
  await publish.getByRole("button", { name: "Crear para revisar" }).click();

  await expect(page).toHaveURL(/\/socials\?post=/);
  await expect(page.getByText("2 posts listos para revisar")).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Revisar post" }),
  ).toBeVisible();

  await page.goto(`/workspace/${brandId}/library`);
  const selectors = page.getByRole("checkbox", {
    name: "Seleccionar latte.png",
  });
  await selectors.nth(0).click();
  await selectors.nth(1).click();
  await page
    .getByRole("toolbar", { name: "Acciones sobre la selección" })
    .getByRole("button", { name: "Publicar" })
    .click();
  await expect(
    publish.getByText("Publica 2 piezas como un carrusel"),
  ).toBeVisible();
  await publish.getByRole("button", { name: /Lanzar ads/ }).click();
  await expect(page).toHaveURL(/\/ads\?draft=/);

  const invalid = await page.request.post(
    `/api/brands/${brandId}/social/posts`,
    {
      data: {
        platforms: ["linkedin"],
        postType: "story",
        assetIds: [first, second],
      },
    },
  );
  expect(invalid.status()).toBe(422);
});
