import { expect, test } from "@playwright/test";
import { userWithBrand } from "./helpers";

// La parte del chat requiere el agente (:4000) con AI_PROVIDER=fake.

test("memoria de marca: el chat la guarda y el Brand DNA la edita y borra", async ({
  page,
}) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/socials`);
  await page
    .getByPlaceholder("Escríbele a Chizpita…")
    .fill("Recuerda que en newsletters llamamos miembros a los suscriptores");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^Listo\./)).toBeVisible({ timeout: 30_000 });

  await page.goto(`/workspace/${brandId}/brand-dna`);
  const list = page.getByRole("list", { name: "Memorias guardadas" });
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await expect(list).toContainText("Newsletter");
  await expect(list).toContainText("llamamos miembros a los suscriptores");

  await page
    .getByLabel("Memoria", { exact: true })
    .fill("Nunca uses fondos negros");
  await page.getByLabel("Ámbito").first().selectOption("image");
  await page.getByRole("button", { name: "Agregar", exact: true }).click();
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(list).toContainText("Imágenes");

  await list.getByRole("button", { name: "Editar memoria" }).first().click();
  const editor = list.getByLabel("Memoria", { exact: true });
  await editor.fill("En newsletters llamamos socios a los suscriptores");
  await list.getByRole("button", { name: "Guardar" }).click();
  await expect(list).toContainText("llamamos socios");

  await list.getByRole("button", { name: "Borrar memoria" }).first().click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  await page.reload();
  await expect(
    page
      .getByRole("list", { name: "Memorias guardadas" })
      .getByRole("listitem"),
  ).toHaveCount(1);

  const foreign = await page.request.delete(
    `/api/brands/${brandId}/memories/not-a-uuid`,
  );
  expect(foreign.status()).toBe(404);
});
