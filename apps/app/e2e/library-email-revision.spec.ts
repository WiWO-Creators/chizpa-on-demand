import { expect, test, type APIRequestContext } from "@playwright/test";
import { userWithBrand } from "./helpers";

// Requiere el agente (:4000) y el worker con AI_PROVIDER=fake.

/**
 * Emails listos de la marca, del más nuevo al más viejo.
 * @param request Contexto con la sesión.
 * @param brandId Marca.
 */
async function readyEmails(request: APIRequestContext, brandId: string) {
  const response = await request.get(
    `/api/brands/${brandId}/assets?type=email&status=ready`,
  );
  const { assets } = (await response.json()) as {
    assets: { id: string; title: string | null }[];
  };
  return assets;
}

test("revisa un email de la Library por prompt y conserva el original", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/library`);
  await page
    .getByPlaceholder("Escríbele a Chizpita…")
    .fill("Escribe un email de bienvenida");
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await readyEmails(page.request, brandId)).length, {
      timeout: 60_000,
    })
    .toBe(1);
  const [original] = await readyEmails(page.request, brandId);

  await page.goto(`/workspace/${brandId}/library?asset=${original!.id}`);
  const viewer = page.getByRole("dialog");
  const instructions = viewer.getByLabel("¿Qué quieres cambiar?");
  const submit = viewer.getByRole("button", { name: "Crear email revisado" });
  await expect(submit).toBeDisabled();
  await instructions.fill("x".repeat(4_001));
  await expect(viewer.getByRole("alert")).toContainText("menos de 4000");
  await expect(submit).toBeDisabled();

  await instructions.fill("Acorta el titular");
  await submit.click();
  await expect(viewer).toBeHidden();
  await expect(
    page
      .getByRole("complementary", { name: "Chizpita" })
      .getByText(`Revisa el email ${original!.id}: Acorta el titular`, {
        exact: true,
      }),
  ).toBeVisible();
  await expect
    .poll(
      async () =>
        (await readyEmails(page.request, brandId)).map((email) => email.title),
      { timeout: 60_000 },
    )
    .toEqual(
      expect.arrayContaining([
        original!.title,
        `[Revisado] ${original!.title}`,
      ]),
    );
});
