import { expect, test, type Page } from "@playwright/test";
import { signUp, uniqueEmail } from "./helpers";

// Requiere el agente (:4000), el worker y el bucket local (SeaweedFS).

/** PNG de 1×1 píxel válido. */
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const BRAND_STEP = /\/onboarding\/([0-9a-f-]{36})\/([a-z-]+)$/;

/**
 * ID de la marca según la URL actual del onboarding.
 * @param page Página en un paso del onboarding.
 */
function brandIdFrom(page: Page): string {
  return BRAND_STEP.exec(new URL(page.url()).pathname)?.[1] ?? "";
}

test("el onboarding manual crea la marca, confirma el Brand DNA e invita al equipo", async ({
  page,
}) => {
  await signUp(page.request, "Ana Prueba", uniqueEmail("onb"));
  await page.goto("/onboarding/new/website-url");
  await expect(
    page.getByRole("heading", { name: "Primero, conozcamos tu marca" }),
  ).toBeVisible();

  await page.getByRole("link", { name: "No tengo sitio web" }).click();
  await page.getByLabel("Nombre de la marca").fill("Café Ana");
  await page
    .getByLabel("Descripción")
    .fill("Cafetería de especialidad en Santiago con tostado propio.");
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page).toHaveURL(/\/select-pillars$/);
  const brandId = brandIdFrom(page);
  expect(brandId).not.toBe("");

  const socials = page.getByRole("checkbox", { name: /Redes/ });
  await socials.click();
  await expect(socials).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(page).toHaveURL(/\/brand-dna-review$/);

  await expect(
    page.getByRole("heading", { name: "Brand DNA extraído" }),
  ).toBeVisible();
  await expect(
    page.getByText("Confirmar identidad → llega al 10 %"),
  ).toBeVisible();
  await expect(page.getByLabel("Nombre de la marca")).toHaveValue("Café Ana");
  await page
    .getByRole("button", { name: "Confirmar identidad", exact: true })
    .click();
  await expect(page.getByText("Completado")).toHaveCount(1);

  await page
    .getByRole("button", { name: "Confirmar identidad visual" })
    .click();
  await page.getByLabel("Tono de voz").fill("Cercano y optimista.");
  await page.getByRole("button", { name: "Confirmar voz y audiencia" }).click();
  await expect(page.getByText("Completado")).toHaveCount(3);

  const confirmProducts = page.getByRole("button", {
    name: "Confirmar productos",
  });
  await expect(confirmProducts).toBeDisabled();
  await page.getByRole("button", { name: "Agregar producto" }).click();
  await expect(
    page.getByText(
      "Agrega un nombre y una imagen para terminar este producto.",
    ),
  ).toBeVisible();
  await page.getByLabel("Nombre", { exact: true }).fill("Latte");
  await page.getByTestId("product-image-input").setInputFiles({
    name: "latte.png",
    mimeType: "image/png",
    buffer: PIXEL_PNG,
  });
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Producto guardado")).toBeVisible();
  await expect(confirmProducts).toBeEnabled();
  await confirmProducts.click();

  await expect(page).toHaveURL(/\/invite-team$/);
  const invitee = uniqueEmail("compa");
  await page.getByLabel("Email del compañero").fill(invitee);
  await page.getByRole("button", { name: "Invitar" }).click();
  // El plan Free trae un solo asiento: la invitación respeta la cuota y el
  // onboarding sigue sin bloquearse.
  await expect(
    page.getByText("Alcanzaste el límite de tu plan."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Continuar" }).click();
  // El pilar elegido abre su vista y arranca solo el primer chat guiado.
  await expect(page).toHaveURL(new RegExp(`/workspace/${brandId}/socials$`));
  const chat = page.getByRole("complementary", { name: "Chizpita" });
  await expect(
    chat.getByText("Ayúdame a crear mi primer post en redes", { exact: true }),
  ).toBeVisible();
  // Se consume al arrancar: recargar no lo repite.
  expect(
    await page.evaluate(
      (key) => sessionStorage.getItem(key),
      `chizpa:first-chat:${brandId}`,
    ),
  ).toBeNull();

  // Con el onboarding cerrado, sus rutas llevan al workspace.
  await page.goto(`/onboarding/${brandId}/select-pillars`);
  await expect(page).toHaveURL(new RegExp(`/workspace/${brandId}/library$`));
});

test("el onboarding con web lanza el research y permite saltar al workspace", async ({
  page,
}) => {
  await signUp(page.request, "Beto Prueba", uniqueEmail("onb-web"));
  await page.goto("/onboarding/new/website-url");

  await page.getByLabel("URL del sitio web").fill("no es una url");
  await page.getByRole("button", { name: "Analizar sitio" }).click();
  await expect(page.getByText("Escribe una URL válida.")).toBeVisible();

  await page.getByLabel("URL del sitio web").fill("example.com");
  await page.getByRole("button", { name: "Analizar sitio" }).click();
  await expect(page).toHaveURL(/\/select-pillars$/);
  const brandId = brandIdFrom(page);
  const dna = await page.request.get(`/api/brands/${brandId}/dna`);
  const body = (await dna.json()) as {
    brand: { name: string; websiteUrl: string; researchStatus: string };
  };
  expect(body.brand.name).toBe("Example");
  expect(body.brand.websiteUrl).toBe("https://example.com/");
  expect(["running", "done", "failed"]).toContain(body.brand.researchStatus);

  await page.getByRole("button", { name: "Saltar" }).click();
  await page
    .getByRole("dialog", { name: "¿Saltar el onboarding?" })
    .getByRole("button", { name: "Ir al workspace" })
    .click();
  await expect(page).toHaveURL(new RegExp(`/workspace/${brandId}/library$`));
});

test("una marca ajena o un paso inválido no se pueden abrir", async ({
  page,
}) => {
  await signUp(page.request, "Caro Prueba", uniqueEmail("onb-404"));
  const missing = await page.goto(
    "/onboarding/00000000-0000-4000-8000-000000000000/select-pillars",
  );
  expect(missing?.status()).toBe(404);
  const badStep = await page.goto("/onboarding/new/brand-dna-review");
  expect(badStep?.status()).toBe(404);
});
