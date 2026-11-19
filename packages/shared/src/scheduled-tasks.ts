import { z } from "zod";

/** Máximo de tareas activas por marca. */
export const MAX_ACTIVE_SCHEDULED_TASKS = 20;
/** Separación mínima entre dos ejecuciones de una tarea. */
export const MIN_TASK_INTERVAL_MS = 3_600_000;

export const SCHEDULED_TASK_STATUSES = ["active", "paused"] as const;
export type ScheduledTaskStatus = (typeof SCHEDULED_TASK_STATUSES)[number];

/** Cron de 5 campos (minuto, hora, día del mes, mes, día de la semana). */
const cronExpression = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((value) => value.split(/\s+/).length === 5, "El cron debe tener 5 campos.");

/** Tarea recurrente creada por el agente. */
export const createScheduledTaskSchema = z.object({
  name: z.string().trim().min(1).max(200),
  prompt: z.string().trim().min(1).max(20_000),
  cronExpression,
  templateId: z.string().max(60).optional(),
});
export type CreateScheduledTaskInput = z.infer<typeof createScheduledTaskSchema>;

/** Cambios sobre una tarea; `expectedRevision` evita pisar ediciones ajenas. */
export const updateScheduledTaskSchema = z.object({
  expectedRevision: z.number().int().positive(),
  name: z.string().trim().min(1).max(200).optional(),
  prompt: z.string().trim().min(1).max(20_000).optional(),
  cronExpression: cronExpression.optional(),
  status: z.enum(SCHEDULED_TASK_STATUSES).optional(),
});
export type UpdateScheduledTaskInput = z.infer<typeof updateScheduledTaskSchema>;

export const SCHEDULED_TASK_TEMPLATE_IDS = [
  "weekly-social",
  "ads-performance",
  "weekly-report",
  "competitor-watch",
  "weekly-blog",
  "trend-ideas",
] as const;
export type ScheduledTaskTemplateId = (typeof SCHEDULED_TASK_TEMPLATE_IDS)[number];

/** Horario sugerido de cada plantilla (cron en la zona de la marca). */
export const SCHEDULED_TASK_TEMPLATE_CRONS: Record<ScheduledTaskTemplateId, string> = {
  "weekly-social": "0 9 * * 1",
  "ads-performance": "0 8 * * 1-5",
  "weekly-report": "0 16 * * 5",
  "competitor-watch": "0 9 * * 1",
  "weekly-blog": "0 9 * * 2",
  "trend-ideas": "0 10 * * 3",
};

/** Tarea tal como la ve la interfaz. */
export interface ScheduledTaskView {
  id: string;
  name: string;
  prompt: string;
  cronExpression: string;
  timezone: string;
  status: ScheduledTaskStatus;
  revision: number;
  templateId: string | null;
  nextRunAt: string | null;
  lastRunAt: string | null;
  createdAt: string;
}
