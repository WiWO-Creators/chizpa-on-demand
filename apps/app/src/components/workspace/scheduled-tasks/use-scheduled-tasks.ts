"use client";
import type { ScheduledTaskView } from "@chizpa/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";

export const scheduledTasksKey = (brandId: string) => ["scheduled-tasks", brandId] as const;

/**
 * Tareas programadas de la marca y sus acciones. Toda mutación refresca la
 * lista, también si falla (por ejemplo, revisión vencida por otra edición).
 * @param brandId Marca.
 */
export function useScheduledTasks(brandId: string) {
  const queryClient = useQueryClient();
  const base = `/api/brands/${brandId}/scheduled-tasks`;
  const onSettled = () => queryClient.invalidateQueries({ queryKey: scheduledTasksKey(brandId) });
  return {
    list: useQuery({
      queryKey: scheduledTasksKey(brandId),
      queryFn: () => apiFetch<{ tasks: ScheduledTaskView[] }>(base).then((body) => body.tasks),
    }),
    setStatus: useMutation({
      mutationFn: (task: ScheduledTaskView) =>
        apiFetch(`${base}/${task.id}`, {
          method: "PATCH",
          json: { expectedRevision: task.revision, status: task.status === "active" ? "paused" : "active" },
        }),
      onSettled,
    }),
    runNow: useMutation({
      mutationFn: (taskId: string) => apiFetch(`${base}/${taskId}/run`, { method: "POST" }),
      onSettled,
    }),
    remove: useMutation({
      mutationFn: (taskId: string) => apiFetch(`${base}/${taskId}`, { method: "DELETE" }),
      onSettled,
    }),
  };
}
