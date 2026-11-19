import "server-only";
import { type ScheduledTaskRow } from "@chizpa/publishing";
import { AppError, type ScheduledTaskView } from "@chizpa/shared";
import { isUuid } from "./access";

/**
 * Fila de tarea a la vista de la interfaz.
 * @param task Fila de `scheduled_tasks`.
 */
export function toTaskView(task: ScheduledTaskRow): ScheduledTaskView {
  return {
    id: task.id,
    name: task.name,
    prompt: task.prompt,
    cronExpression: task.cronExpression,
    timezone: task.timezone,
    status: task.status,
    revision: task.revision,
    templateId: task.templateId,
    nextRunAt: task.nextRunAt?.toISOString() ?? null,
    lastRunAt: task.lastRunAt?.toISOString() ?? null,
    createdAt: task.createdAt.toISOString(),
  };
}

/**
 * Valida el id de tarea de la URL.
 * @throws AppError NOT_FOUND si no es un UUID.
 */
export function requireTaskId(taskId: string): string {
  if (!isUuid(taskId)) throw new AppError("NOT_FOUND", "Tarea no encontrada.");
  return taskId;
}
