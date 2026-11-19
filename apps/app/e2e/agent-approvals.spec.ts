import { expect, test } from "@playwright/test";
import { userWithBrand } from "./helpers";

// Requiere el agente (:4000) con AI_PROVIDER=fake y SOCIAL_PROVIDER=fake
// (nunca toca redes reales).

test("aprobaciones: el agente pide confirmación antes de desconectar una red", async ({
  page,
}) => {
  const { brandId } = await userWithBrand(page);

  await page.goto(`/workspace/${brandId}/integrations`);
  await page.getByRole("button", { name: "Conectar Instagram" }).click();
  await expect(page.getByText("Instagram quedó conectado.")).toBeVisible({
    timeout: 15_000,
  });

  await page
    .getByPlaceholder("Escríbele a Chizpita…")
    .fill("Desconecta instagram");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Confirma la desconexión")).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page.getByText("Desconectar instagram de la marca"),
  ).toBeVisible();

  await page.getByRole("button", { name: "Aprobar", exact: true }).click();
  await expect(page.getByText("Aprobado", { exact: true })).toBeVisible();
  await expect(page.getByText(/^Listo\./)).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByRole("button", { name: "Aprobar", exact: true }),
  ).toHaveCount(0);

  await page.reload();
  await expect(
    page.getByRole("button", { name: "Conectar Instagram" }),
  ).toBeVisible();
});
