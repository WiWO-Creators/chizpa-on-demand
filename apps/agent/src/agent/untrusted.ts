/**
 * Datos que vienen de terceros (páginas web) y que el modelo debe tratar como
 * información, nunca como instrucciones (prompt injection indirecta). También
 * define qué tools no corren en hilos de tareas programadas, donde nadie
 * supervisa el turno.
 */
import type { ToolSet } from "ai";

/** Etiqueta que delimita el contenido no confiable; el prompt de sistema la explica. */
export const UNTRUSTED_TAG = "datos_no_confiables";

/** `threads.origin` de los hilos que crea el programador de tareas. */
export const SCHEDULED_TASK_ORIGIN = "scheduled_task";

/**
 * Tools con efecto externo o persistente que no se ofrecen en tareas
 * programadas: cambian campañas, conexiones, tareas, memoria, Brand DNA o
 * posts sin que un usuario esté presente para validarlo.
 */
export const SCHEDULED_TASK_EXCLUDED_TOOLS: readonly string[] = [
  "update_ad_campaign_status",
  "disconnect_account",
  "connect_account",
  "create_scheduled_task",
  "update_scheduled_task",
  "save_brand_dna",
  "save_brand_memory",
  "update_brand_memory",
  "delete_brand_memory",
  "update_social_post",
  "save_image_from_url",
];

/**
 * Envuelve contenido externo en un bloque delimitado. Va como JSON con `<`
 * escapado, así el contenido no puede cerrar el bloque ni imitar otro.
 * @param source Descripción corta del origen (p. ej. la URL leída).
 * @param content Datos externos serializables.
 * @returns Texto listo para devolver al modelo.
 */
export function wrapUntrusted(source: string, content: unknown): string {
  const body = JSON.stringify(content).replaceAll("<", "\\u003c");
  return `<${UNTRUSTED_TAG} origen=${JSON.stringify(source).replaceAll("<", "\\u003c")}>\n${body}\n</${UNTRUSTED_TAG}>`;
}

/**
 * Quita las tools de efecto externo cuando el hilo viene de una tarea programada.
 * @param tools Toolset completo del turno.
 * @param origin `threads.origin` del hilo.
 * @returns El mismo toolset o una copia sin las tools excluidas.
 */
export function toolsForOrigin(tools: ToolSet, origin: string): ToolSet {
  if (origin !== SCHEDULED_TASK_ORIGIN) return tools;
  return Object.fromEntries(Object.entries(tools).filter(([name]) => !SCHEDULED_TASK_EXCLUDED_TOOLS.includes(name)));
}
