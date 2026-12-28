import { listScheduledTasks } from "@chizpa/publishing";
import { requireBrandAccess } from "@/lib/access";
import { authed } from "@/lib/api";
import { db } from "@/lib/db";
import { toTaskView } from "@/lib/scheduled-tasks";

type Params = { brandId: string };

/** Tareas programadas de la marca. Se crean desde el chat. */
export const GET = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const tasks = await listScheduledTasks(db, brand.id);
  return { tasks: tasks.map(toTaskView) };
});
