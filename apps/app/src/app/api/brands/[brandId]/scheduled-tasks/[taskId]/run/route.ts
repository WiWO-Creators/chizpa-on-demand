import { runScheduledTaskNow } from "@chizpa/publishing";
import { requireBrandAccess } from "@/lib/access";
import { authed } from "@/lib/api";
import { db } from "@/lib/db";
import { requireTaskId, toTaskView } from "@/lib/scheduled-tasks";

type Params = { brandId: string; taskId: string };

/** Ejecuta la tarea en la próxima pasada del scheduler; el horario sigue igual. */
export const POST = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const task = await runScheduledTaskNow(db, brand.id, requireTaskId(params.taskId));
  return { task: toTaskView(task) };
});
