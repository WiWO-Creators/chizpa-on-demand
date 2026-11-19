import { deleteScheduledTask, updateScheduledTask } from "@chizpa/publishing";
import { updateScheduledTaskSchema } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { db } from "@/lib/db";
import { requireTaskId, toTaskView } from "@/lib/scheduled-tasks";

type Params = { brandId: string; taskId: string };

/** Pausa, reanuda o edita una tarea (con `expectedRevision`). */
export const PATCH = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const taskId = requireTaskId(params.taskId);
  const input = await parseBody(req, updateScheduledTaskSchema);
  return { task: toTaskView(await updateScheduledTask(db, brand.id, taskId, input)) };
});

/** Borra la tarea y su historial de ejecuciones. */
export const DELETE = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  await deleteScheduledTask(db, brand.id, requireTaskId(params.taskId));
  return { ok: true };
});
