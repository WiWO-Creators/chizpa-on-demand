import { createBrandSchema } from "@chizpa/shared";
import { requireTeamRole } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { requireWritableTeam } from "@/lib/billing/write-guard";
import { createBrand, listBrands } from "@/lib/brands";
import { activeTeamId } from "@/lib/session";

/** Marcas del equipo activo. */
export const GET = authed(async ({ session }) => {
  const teamId = await activeTeamId(session);
  await requireTeamRole(session.user.id, teamId);
  return { items: await listBrands(teamId) };
});

/** Crea una marca en el equipo activo (valida la cuota del plan). */
export const POST = authed(async ({ req, session }) => {
  const input = await parseBody(req, createBrandSchema);
  const teamId = await activeTeamId(session);
  await requireTeamRole(session.user.id, teamId);
  await requireWritableTeam(session, teamId);
  const brand = await createBrand(teamId, session.user.id, input, session.user.timezone ?? "America/Santiago");
  return Response.json(brand, { status: 201 });
});
