import { expect, test } from "@playwright/test";
import { uploadAsset, userWithBrand } from "./helpers";

// Requiere el agente (:4000), el worker con AI_PROVIDER=fake y el bucket local.

test("la Library lleva una selección al chat y descarga blogs en HTML y Word", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { brandId } = await userWithBrand(page);
  const first = await uploadAsset(page.request, brandId);
  const second = await uploadAsset(page.request, brandId);

  await page.goto(`/workspace/${brandId}/library`);
  const selectors = page.getByRole("checkbox", {
    name: "Seleccionar latte.png",
  });
  await selectors.nth(0).click();
  await selectors.nth(1).click();
  await page
    .getByRole("toolbar", { name: "Acciones sobre la selección" })
    .getByRole("button", { name: "Editar en el chat" })
    .click();
  await expect(
    page.getByRole("list", { name: "Adjuntos enviados" }).getByRole("listitem"),
  ).toHaveCount(2, { timeout: 30_000 });
  await expect(
    page.getByText(new RegExp(`${first}|${second}`)).first(),
  ).toBeVisible();
  await expect(page.getByText(/^Listo\./)).toBeVisible({ timeout: 30_000 });

  await page
    .getByPlaceholder("Escríbele a Chizpita…")
    .fill("Escribe un blog sobre el latte de temporada");
  await page.keyboard.press("Enter");
  let blogId = "";
  await expect
    .poll(
      async () => {
        const response = await page.request.get(
          `/api/brands/${brandId}/assets?type=blog&status=ready`,
        );
        const { assets } = (await response.json()) as {
          assets: { id: string }[];
        };
        blogId = assets[0]?.id ?? "";
        return blogId;
      },
      { timeout: 60_000 },
    )
    .not.toBe("");

  await page.goto(`/workspace/${brandId}/library?asset=${blogId}`);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Descargar" })
    .click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Word (.docx)" }).click();
  expect((await downloading).suggestedFilename()).toMatch(/\.docx$/);

  const html = await page.request.get(
    `/api/assets/${blogId}/download?format=html`,
  );
  expect(html.headers()["content-type"]).toContain("text/html");
  expect(await html.text()).toMatch(/^<!doctype html>/);
  const invalid = await page.request.get(
    `/api/assets/${blogId}/download?format=pdf`,
  );
  expect(invalid.status()).toBe(422);
});
