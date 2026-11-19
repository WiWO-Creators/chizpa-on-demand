import { count, eq } from "drizzle-orm";
import { billingPolicy } from "@chizpa/credits";
import { schema } from "@chizpa/db";
import { AppError } from "@chizpa/shared";
import { requireTeamRole } from "@/lib/access";
import { authed } from "@/lib/api";
import { db } from "@/lib/db";
import { env } from "@/lib/env";

const { organization, referrals } = schema;

/** Enlace de referido del equipo, premio por lado y cuántos equipos invitó. */
export const GET = authed<{ teamId: string }>(async ({ params, session }) => {
  await requireTeamRole(session.user.id, params.teamId);
  const [team] = await db.select({ code: organization.referralCode }).from(organization).where(eq(organization.id, params.teamId));
  if (!team?.code) throw new AppError("NOT_FOUND", "El equipo no tiene código de referido.");
  const rows = await db
    .select({ status: referrals.status, total: count() })
    .from(referrals)
    .where(eq(referrals.referrerTeamId, params.teamId))
    .groupBy(referrals.status);
  const total = (status: "pending" | "rewarded") => rows.find((row) => row.status === status)?.total ?? 0;
  const url = new URL("/signup", env().APP_URL);
  url.searchParams.set("ref", team.code);
  return {
    code: team.code,
    url: url.toString(),
    rewardCredits: billingPolicy.referralRewardCredits,
    pending: total("pending"),
    rewarded: total("rewarded"),
  };
});
