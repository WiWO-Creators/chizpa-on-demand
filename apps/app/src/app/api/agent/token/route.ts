import { z } from "zod";
import { requireBrandAccess } from "@/lib/access";
import { signAgentToken } from "@/lib/agent-token";
import { authed, parseBody } from "@/lib/api";

const bodySchema = z.object({ brandId: z.string().min(1) });

/** Token corto (5 min) para que el navegador hable con el agente sobre una marca. */
export const POST = authed(async ({ req, session }) => {
  const { brandId } = await parseBody(req, bodySchema);
  const { brand } = await requireBrandAccess(session.user.id, brandId);
  return signAgentToken({ sub: session.user.id, teamId: brand.teamId, brandId: brand.id, imp: Boolean(session.session.impersonatedBy) });
});
