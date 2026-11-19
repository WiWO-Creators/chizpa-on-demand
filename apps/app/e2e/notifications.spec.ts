import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { userWithBrand } from "./helpers";

// Los avisos los crea el worker al publicar; aquí se siembran directo en la base.
const dbUrl = process.env.E2E_DATABASE_URL;

test("campana: muestra avisos sin leer, abre la vista y los marca como vistos", async ({ page }) => {
  test.skip(!dbUrl, "Requiere E2E_DATABASE_URL para sembrar notificaciones.");
  const { brandId } = await userWithBrand(page);
  const session = (await (await page.request.get("/api/auth/get-session")).json()) as { user: { id: string } };
  const sql = postgres(dbUrl!, { max: 1 });
  try {
    await sql`
      insert into notifications (id, user_id, kind, payload, created_at) values
        (gen_random_uuid(), ${session.user.id}, 'post_failed', ${sql.json({ brandId, label: "Latte de otoño", provider: "instagram" })}, now() - interval '2 hours'),
        (gen_random_uuid(), ${session.user.id}, 'article_published', ${sql.json({ brandId, label: "café de especialidad" })}, now())`;
  } finally {
    await sql.end();
  }

  await page.goto(`/workspace/${brandId}/library`);
  const bell = page.getByRole("button", { name: "Notificaciones, 2 sin leer" });
  await expect(bell).toBeVisible();
  await bell.click();
  const menu = page.getByRole("menu");
  await expect(menu.getByText("No se pudo publicar tu post en Instagram")).toBeVisible();
  await expect(menu.getByText("Latte de otoño")).toBeVisible();
  await expect(menu.getByLabel("Nueva")).toHaveCount(2);

  await menu.getByRole("menuitem", { name: /Se publicó tu artículo en el blog/ }).click();
  await expect(page).toHaveURL(new RegExp(`/workspace/${brandId}/seo`));
  await expect(page.getByRole("button", { name: "Notificaciones", exact: true })).toBeVisible();
  const saved = (await (await page.request.get("/api/me/notifications")).json()) as { unread: number; items: unknown[] };
  expect(saved).toMatchObject({ unread: 0 });
  expect(saved.items).toHaveLength(2);
});

test("campana vacía", async ({ page }) => {
  const { brandId } = await userWithBrand(page);
  await page.goto(`/workspace/${brandId}/library`);
  await page.getByRole("button", { name: "Notificaciones", exact: true }).click();
  await expect(page.getByRole("menu").getByText("Todo al día")).toBeVisible();
});
