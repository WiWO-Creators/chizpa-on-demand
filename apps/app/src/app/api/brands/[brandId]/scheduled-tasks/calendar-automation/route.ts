import { getCalendarAutomation } from "@chizpa/publishing";
import { CALENDAR_AUTOMATION_PILLARS } from "@chizpa/shared";
import { z } from "zod";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseWith } from "@/lib/api";
import { db } from "@/lib/db";

type Params = { brandId: string };

const querySchema = z.object({ pillar: z.enum(CALENDAR_AUTOMATION_PILLARS) });

/** Uso del calendario de redes o blog, para sugerir automatizarlo con una tarea semanal. */
export const GET = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const { pillar } = parseWith(querySchema, {
    pillar: req.nextUrl.searchParams.get("pillar"),
  });
  return getCalendarAutomation(db, brand.id, pillar);
});
