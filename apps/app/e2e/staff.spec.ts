import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { PASSWORD, signUp, uniqueEmail, userWithBrand } from "./helpers";

// El rol de staff no se asigna por la app: se siembra directo en la base.
const dbUrl = process.env.E2E_DATABASE_URL;

/**
 * Registra un usuario, lo promueve a staff y vuelve a entrar para que la
 * sesión (y su caché en cookie) traiga el rol nuevo.
 * @param page Página de Playwright.
 * @returns Email del staff.
 */
async function signInAsStaff(page: Page): Promise<string> {
  const email = uniqueEmail("staff");
  await signUp(page.request, "Sofía Staff", email);
  const sql = postgres(dbUrl!, { max: 1 });
  try {
    await sql`update "user" set role = 'admin' where email = ${email}`;
  } finally {
    await sql.end();
  }
  await page.context().clearCookies();
  const signedIn = await page.request.post("/api/auth/sign-in/email", { data: { email, password: PASSWORD } });
  expect(signedIn.ok()).toBeTruthy();
  return email;
}

test("staff: ajusta créditos y límites, entra como el cliente y vuelve", async ({ page, browser }) => {
  test.skip(!dbUrl, "Requiere E2E_DATABASE_URL para asignar el rol de staff.");
  const customerContext = await browser.newContext();
  const customer = await userWithBrand(await customerContext.newPage());
  await customerContext.close();
  await signInAsStaff(page);

  await page.goto("/staff");
  await page.getByRole("searchbox", { name: "Buscar equipos" }).fill(customer.email);
  await page.getByRole("searchbox", { name: "Buscar equipos" }).press("Enter");
  await page.getByRole("button", { name: new RegExp(customer.email) }).click();
  const team = page.getByRole("article");
  await expect(team.getByRole("heading", { level: 2 })).toBeVisible();

  await team.getByLabel("Créditos", { exact: true }).fill("25");
  await team.getByLabel("Motivo").first().fill("Compensación por caída del servicio");
  await team.getByRole("button", { name: "Ajustar saldo" }).click();
  await expect(page.getByText("Saldo ajustado")).toBeVisible();
  await expect(team.getByRole("listitem").filter({ hasText: "[staff] Compensación por caída del servicio" })).toContainText("+25");

  await team.getByLabel("Marcas", { exact: true }).fill("5");
  await team.getByLabel("Motivo").nth(1).fill("Piloto de agencia acordado");
  await team.getByRole("button", { name: "Guardar límites" }).click();
  await expect(page.getByText("Límites actualizados")).toBeVisible();
  await expect(team.getByText(/Marcas 1\/5/)).toBeVisible();

  await team.getByRole("button", { name: "Entrar como" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Motivo/).fill("Ticket 4821: no ve su calendario");
  await dialog.getByRole("button", { name: "Entrar", exact: true }).click();
  // Sin marca reciente, el cliente entra al selector de marcas; el aviso se ve en toda la app.
  await expect(page).toHaveURL(/\/brands$/);
  const banner = page.getByRole("status").filter({ hasText: customer.email });
  await expect(banner).toBeVisible();
  await page.goto(`/workspace/${customer.brandId}/library`);
  await expect(banner).toBeVisible();
  // Mientras impersona no puede borrar ni cobrar, ni conserva acceso al panel.
  expect((await page.request.delete(`/api/brands/${customer.brandId}`)).status()).toBe(403);
  expect((await page.request.get("/api/staff/teams?q=ab")).status()).toBe(404);

  await banner.getByRole("button", { name: "Salir" }).click();
  await expect(page).toHaveURL(/\/staff$/);
  await expect(page.getByRole("heading", { name: "Panel de staff" })).toBeVisible();

  const sql = postgres(dbUrl!, { max: 1 });
  try {
    const [log] = await sql`
      select l.reason, l.session_id, l.ended_at from impersonation_log l
      join "user" u on u.id = l.target_user_id where u.email = ${customer.email}`;
    expect(log).toMatchObject({ reason: "Ticket 4821: no ve su calendario" });
    expect(log?.session_id).toBeTruthy();
    expect(log?.ended_at).toBeTruthy();
  } finally {
    await sql.end();
  }
});

test("staff: impersonar sin motivo registrado por la API de Better Auth falla", async ({ page, browser }) => {
  test.skip(!dbUrl, "Requiere E2E_DATABASE_URL para asignar el rol de staff.");
  const customerContext = await browser.newContext();
  const customerPage = await customerContext.newPage();
  await userWithBrand(customerPage);
  const target = (await (await customerPage.request.get("/api/auth/get-session")).json()) as { user: { id: string } };
  await customerContext.close();
  const staffEmail = await signInAsStaff(page);

  const direct = await page.request.post("/api/auth/admin/impersonate-user", { data: { userId: target.user.id } });
  expect(direct.ok()).toBeFalsy();
  const session = (await (await page.request.get("/api/auth/get-session")).json()) as { user: { email: string } };
  expect(session.user.email).toBe(staffEmail);
});

test("sin rol de staff el panel y su API no existen", async ({ page }) => {
  const { email } = await userWithBrand(page);
  const response = await page.goto("/staff");
  expect(response?.status()).toBe(404);
  expect((await page.request.get(`/api/staff/teams?q=${encodeURIComponent(email)}`)).status()).toBe(404);
  const impersonate = await page.request.post("/api/staff/impersonate", { data: { userId: "x", reason: "probando acceso" } });
  expect(impersonate.status()).toBe(404);
  const direct = await page.request.post("/api/auth/admin/impersonate-user", { data: { userId: "x" } });
  expect(direct.ok()).toBeFalsy();
});
