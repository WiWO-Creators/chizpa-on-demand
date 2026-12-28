import { expect, type Page, test } from "@playwright/test";
import { userWithBrand } from "./helpers";

// Requiere el agente (:4000, con el scheduler) y el worker con AI_PROVIDER=fake.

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
 * Abre el menú de opciones de una tarea y elige una acción.
 * @param page Página.
 * @param name Nombre de la tarea.
 * @param action Texto de la opción.
 */
async function taskAction(page: Page, name: string, action: string): Promise<void> {
  await page.getByRole("button", { name: `Opciones de ${name}` }).click();
  await page.getByRole("menuitem", { name: action }).click();
}

test("tareas programadas: se crean por chat, se pausan, se ejecutan ya y se borran", async ({ page }) => {
  test.setTimeout(120_000);
  const { brandId } = await userWithBrand(page);
  const name = "Posts semanales";
  await page.goto(`/workspace/${brandId}/scheduled-tasks`);
  await expect(page.getByRole("heading", { name: "Tareas programadas" })).toBeVisible();
  await expect(page.getByText("Aún no hay tareas programadas")).toBeVisible();

  await page.getByRole("button", { name: /Contenido social semanal/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Iniciado en el chat" })).toBeVisible();
  await expect(page.getByText(/Configura una tarea recurrente: cada semana, crea los posts/).first()).toBeVisible();
  await expect(page.getByText("Iniciado en el chat")).toBeHidden({ timeout: 30_000 });

  await sendChat(page, `Crea la tarea "${name}" con cron "0 9 * * 1": Crea una imagen del latte de temporada`);
  const card = page.getByRole("listitem").filter({ hasText: name });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card.getByText("Activa")).toBeVisible();
  await expect(card.getByText(/lunes.*\(.+\/.+\)/)).toBeVisible();

  await taskAction(page, name, "Pausar");
  await expect(card.getByText("Pausada")).toBeVisible();
  await taskAction(page, name, "Reanudar");
  await expect(card.getByText("Activa")).toBeVisible();

  await taskAction(page, name, "Ejecutar ahora");
  await expect(page.getByText("La tarea se ejecutará en unos segundos")).toBeVisible();
  await expect
    .poll(
      async () => {
        const response = await page.request.get(`/api/brands/${brandId}/assets?type=image&status=ready`);
        const { assets } = (await response.json()) as { assets: unknown[] };
        return assets.length;
      },
      { timeout: 60_000 },
    )
    .toBeGreaterThan(0);
  const tasks = await page.request.get(`/api/brands/${brandId}/scheduled-tasks`);
  const [task] = ((await tasks.json()) as { tasks: { lastRunAt: string | null; nextRunAt: string }[] }).tasks;
  expect(task?.lastRunAt).not.toBeNull();
  expect(new Date(task!.nextRunAt).getTime()).toBeGreaterThan(Date.now());

  await taskAction(page, name, "Borrar");
  const dialog = page.getByRole("dialog", { name: "¿Borrar la tarea programada?" });
  await expect(dialog.getByText(`“${name}” dejará de ejecutarse.`, { exact: false })).toBeVisible();
  await dialog.getByRole("button", { name: "Borrar" }).click();
  await expect(page.getByText("Aún no hay tareas programadas")).toBeVisible();
});
