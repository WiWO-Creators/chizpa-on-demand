import { expect, type Page, test } from "@playwright/test";
import { userWithBrand } from "./helpers";

// Requiere el agente (:4000) y el worker con AI_PROVIDER=fake. Usa el destino
// "Personalizado", que no envía nada fuera: el sitio lee el endpoint público.

const DAY_MS = 86_400_000;
const BLOG_URL = "https://cafe.example/blog";

/**
 * Envía un mensaje al chat de la marca.
 * @param page Página abierta en el workspace.
 * @param text Mensaje.
 */
async function sendChat(page: Page, text: string): Promise<void> {
  await page.getByPlaceholder("Escríbele a Chizpita…").fill(text);
  await page.keyboard.press("Enter");
}

/**
 * Espera a que el worker termine el blog pedido por chat y devuelve su id.
 * @param page Página autenticada.
 * @param brandId Marca.
 */
async function waitForBlog(page: Page, brandId: string): Promise<string> {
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
  return blogId;
}

/**
 * Abre la vista SEO en el mes del artículo.
 * @param page Página.
 * @param brandId Marca.
 * @param target Fecha programada.
 */
async function openSeo(page: Page, brandId: string, target: Date) {
  await page.goto(`/workspace/${brandId}/seo`);
  await expect(
    page.getByRole("heading", { name: "Calendario SEO" }),
  ).toBeVisible();
  if (target.getUTCMonth() !== new Date().getUTCMonth()) {
    await page.getByRole("button", { name: "Mes siguiente" }).click();
  }
}

test("seo: el asistente planifica ideas, se escribe una, se edita el borrador y se marca publicada", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/seo`);
  await page
    .getByRole("button", { name: "Configura tu calendario de blog" })
    .click();
  const wizard = page.getByRole("dialog", {
    name: "Configura tu calendario de blog",
  });
  await wizard.getByRole("button", { name: "1", exact: true }).click();
  await expect(wizard.getByText("2 ideas en tu calendario")).toBeVisible();
  await wizard.getByRole("button", { name: "Crear ideas →" }).click();
  await expect(page.getByText("Tu mes está planificado")).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page.getByRole("button", { name: "Crear posts de blog" }),
  ).toBeVisible();

  const range = new URLSearchParams({
    from: new Date().toISOString(),
    to: new Date(Date.now() + 20 * DAY_MS).toISOString(),
  });
  const listed = await page.request.get(
    `/api/brands/${brandId}/seo/articles?${range.toString()}`,
  );
  const { articles } = (await listed.json()) as {
    articles: { id: string; status: string; topic: string }[];
  };
  expect(articles).toHaveLength(2);
  expect(articles.every((article) => article.status === "idea")).toBe(true);
  const idea = articles[0]!;

  await page.goto(`/workspace/${brandId}/seo?article=${idea.id}`);
  const proposal = page.getByRole("dialog", { name: "Propuesta de artículo" });
  await expect(proposal.getByText("Keyword objetivo")).toBeVisible();
  await expect(proposal.getByText(idea.topic)).toBeVisible();
  await proposal.getByRole("button", { name: "Crear artículo" }).click();

  const review = page.getByRole("dialog", { name: "Revisar artículo" });
  await expect(review).toBeVisible({ timeout: 60_000 });
  await review.getByRole("button", { name: "Editar borrador" }).click();
  const draft = page.getByRole("dialog", { name: "Editar borrador" });
  await draft
    .getByLabel("Título", { exact: true })
    .fill("Guía del latte de temporada");
  await draft.getByLabel("Slug", { exact: true }).fill("guia-latte-temporada");
  await draft.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByText("Borrador guardado")).toBeVisible();
  await expect(
    review.getByText("guia-latte-temporada", { exact: true }),
  ).toBeVisible();

  await review.getByRole("button", { name: "Marcar como publicado" }).click();
  const mark = page.getByRole("dialog", { name: "Marcar como publicado" });
  await mark.getByLabel("URL del artículo").fill(`${BLOG_URL}/guia-latte`);
  await mark.getByRole("button", { name: "Marcar como publicado" }).click();
  await expect(page.getByText("Artículo marcado como publicado")).toBeVisible();
  const published = page.getByRole("dialog", { name: "Artículo publicado" });
  await expect(
    published.getByRole("link", { name: "Ver artículo" }),
  ).toHaveAttribute("href", `${BLOG_URL}/guia-latte`);
});

test("seo: el agente programa un artículo, se conecta el blog, se aprueba, reprograma, publica y desconecta", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { brandId } = await userWithBrand(page);
  const target = new Date(Date.now() + 2 * DAY_MS);
  target.setUTCHours(15, 0, 0, 0);
  const iso = target.toISOString().replace(".000Z", "Z");

  await openSeo(page, brandId, target);
  await sendChat(page, "Escribe un blog sobre el latte de temporada");
  const blogId = await waitForBlog(page, brandId);
  await sendChat(page, `Programa el artículo ${blogId} para ${iso}`);
  const chip = page.getByRole("button", {
    name: /Abrir artículo .* \(Borrador\)/,
  });
  await expect(chip).toBeVisible({ timeout: 30_000 });

  await chip.click();
  const review = page.getByRole("dialog", { name: "Revisar artículo" });
  await expect(
    review.getByText("Conecta tu blog para poder publicar este artículo."),
  ).toBeVisible();
  await expect(review.getByLabel("Vista previa del artículo")).toBeVisible();
  await review.getByRole("button", { name: "Aprobar y programar" }).click();
  await expect(
    page.getByText("Conecta la cuenta o el blog antes de programar."),
  ).toBeVisible();

  await page.goto(`/workspace/${brandId}/integrations`);
  await page.getByRole("button", { name: "Conectar Personalizado" }).click();
  const connect = page.getByRole("dialog", { name: "Conectar Personalizado" });
  await connect.getByLabel("URL de tu blog").fill("ftp://cafe.example");
  await connect.getByRole("button", { name: "Verificar y conectar" }).click();
  await expect(connect.getByRole("alert")).toHaveText(
    "Revisa los datos ingresados.",
  );
  await connect.getByLabel("URL de tu blog").fill(BLOG_URL);
  await connect.getByRole("button", { name: "Verificar y conectar" }).click();
  await expect(page.getByText("Personalizado quedó conectado.")).toBeVisible();
  await expect(connect.getByText("Endpoint de artículos")).toBeVisible();
  await connect.getByRole("button", { name: "Listo" }).click();
  await expect(page.getByText(`Conectado • ${BLOG_URL}`)).toBeVisible();

  await openSeo(page, brandId, target);
  await page
    .getByRole("button", { name: /Abrir artículo .* \(Borrador\)/ })
    .click();
  await page.getByRole("button", { name: "Aprobar y programar" }).click();
  await expect(page.getByText("Artículo aprobado y programado")).toBeVisible();
  const scheduled = page.getByRole("dialog", { name: "Artículo programado" });
  await expect(
    scheduled.getByText("Se publicará en Personalizado."),
  ).toBeVisible();

  await scheduled.getByRole("button", { name: "Reprogramar" }).click();
  const reschedule = page.getByRole("dialog", {
    name: "Reprogramar artículo",
  });
  await reschedule.getByRole("button", { name: "Hora −" }).click();
  await reschedule
    .getByRole("button", { name: "Confirmar nuevo horario" })
    .click();
  await expect(page.getByText("Nueva fecha guardada")).toBeVisible();

  await scheduled
    .getByRole("button", { name: "Cancelar programación" })
    .click();
  await expect(
    page.getByText("Programación cancelada. El artículo volvió a borrador."),
  ).toBeVisible();

  await page.getByRole("button", { name: "Publicar ahora" }).click();
  const published = page.getByRole("dialog", { name: "Artículo publicado" });
  await expect(published).toBeVisible({ timeout: 90_000 });
  await expect(
    published.getByRole("link", { name: "Ver artículo" }),
  ).toHaveAttribute("href", new RegExp(`^${BLOG_URL}/`));

  const integration = await page.request.get(
    `/api/brands/${brandId}/integrations/seo`,
  );
  const { connection } = (await integration.json()) as {
    connection: { publishKey: string };
  };
  const feed = await page.request.get(
    `/api/public/seo/${connection.publishKey}`,
  );
  expect(feed.headers()["access-control-allow-origin"]).toBe("*");
  const { articles } = (await feed.json()) as {
    articles: { url: string; html: string }[];
  };
  expect(articles).toHaveLength(1);
  expect(articles[0]?.url).toMatch(new RegExp(`^${BLOG_URL}/`));
  expect(articles[0]?.html).toContain("<p>");
  expect(
    (await page.request.get("/api/public/seo/clave-inexistente-123")).status(),
  ).toBe(404);

  await page.goto(`/workspace/${brandId}/integrations`);
  await page.getByRole("button", { name: "Desconectar Personalizado" }).click();
  await page.getByRole("button", { name: "Desconectar", exact: true }).click();
  await expect(
    page.getByText("Personalizado quedó desconectado."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Conectar Personalizado" }),
  ).toBeVisible();
});

test("seo: las automatizaciones se guardan y la aprobación pide un sitio conectado", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/seo`);
  const manage = page.getByRole("button", {
    name: "Gestionar automatizaciones",
  });
  await page
    .getByRole("button", { name: "Configura tu calendario de blog" })
    .click();
  await expect(manage).toHaveCount(0);
  const wizard = page.getByRole("dialog", {
    name: "Configura tu calendario de blog",
  });
  await wizard.getByRole("button", { name: "1", exact: true }).click();
  await wizard.getByRole("button", { name: "Crear ideas →" }).click();
  await expect(page.getByText("Tu mes está planificado")).toBeVisible({
    timeout: 30_000,
  });

  await manage.click();
  const dialog = page.getByRole("dialog", {
    name: "Gestionar automatizaciones",
  });
  const approval = dialog.getByRole("switch", {
    name: "Aprobación y publicación automáticas",
  });
  await expect(approval).toBeDisabled();
  await expect(dialog.getByText("Necesita un sitio conectado.")).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "1", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: "2", exact: true }).click();
  await dialog.getByRole("switch", { name: "Ideas automáticas" }).click();
  const writing = dialog.getByRole("switch", {
    name: "Redacción automática de artículos",
  });
  await writing.click();
  await expect(writing).toHaveAttribute("aria-checked", "true");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Automatizaciones guardadas")).toBeVisible();
  await expect(dialog).toBeHidden();
  const saved = await page.request.get(
    `/api/brands/${brandId}/seo/automations`,
  );
  expect((await saved.json()).automations).toEqual({
    postsPerWeek: 2,
    autoIdeas: true,
    autoWrite: true,
    autoApprove: false,
  });
  const forced = await page.request.put(
    `/api/brands/${brandId}/seo/automations`,
    {
      data: {
        postsPerWeek: 2,
        autoIdeas: true,
        autoWrite: true,
        autoApprove: true,
      },
    },
  );
  expect(forced.status()).toBe(409);

  await page.goto(`/workspace/${brandId}/integrations`);
  await page.getByRole("button", { name: "Conectar Personalizado" }).click();
  const connect = page.getByRole("dialog", { name: "Conectar Personalizado" });
  await connect.getByLabel("URL de tu blog").fill(BLOG_URL);
  await connect.getByRole("button", { name: "Verificar y conectar" }).click();
  await expect(page.getByText("Personalizado quedó conectado.")).toBeVisible();
  await connect.getByRole("button", { name: "Listo" }).click();

  await page.goto(`/workspace/${brandId}/seo`);
  await manage.click();
  await expect(approval).toBeEnabled();
  await expect(
    dialog.getByRole("switch", { name: "Ideas automáticas" }),
  ).toHaveAttribute("aria-checked", "true");
  await approval.click();
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Automatizaciones guardadas")).toBeVisible();
  const approved = await page.request.get(
    `/api/brands/${brandId}/seo/automations`,
  );
  expect((await approved.json()).automations).toMatchObject({
    autoApprove: true,
  });
});
