/**
 * Estado de un hilo en el cliente, derivado de los eventos del agente.
 * Es puro para poder probarlo y para que la reconexión (que reenvía ítems ya
 * conocidos) sea idempotente: los ítems se identifican por `id`.
 */
import type { AgentEvent, ThreadItem, ThreadSummary } from "@chizpa/shared";

export interface ThreadState {
  thread: ThreadSummary | null;
  items: ThreadItem[];
  /** Mayor `seq` conocido, para pedir `/resume`. */
  lastSeq: number;
  /** `true` mientras hay un turno en curso. */
  running: boolean;
  error: { code: string; message: string; retryable: boolean } | null;
  progress: Record<string, { text: string; percent?: number }>;
}

export const emptyThreadState: ThreadState = { thread: null, items: [], lastSeq: 0, running: false, error: null, progress: {} };

/** Inserta o reemplaza un ítem manteniendo el orden por `seq`. */
function upsert(items: ThreadItem[], item: ThreadItem): ThreadItem[] {
  const index = items.findIndex((current) => current.id === item.id);
  if (index >= 0) return items.map((current, i) => (i === index ? item : current));
  const next = [...items, item];
  return next.at(-2) && next.at(-2)!.seq > item.seq ? next.sort((a, b) => a.seq - b.seq) : next;
}

/** Agrega texto al mensaje del asistente que se está escribiendo. */
function appendDelta(items: ThreadItem[], itemId: string, delta: string): ThreadItem[] {
  return items.map((item) => (item.id === itemId && item.type === "assistant_message" ? { ...item, payload: { text: item.payload.text + delta } } : item));
}

/**
 * Aplica un evento del agente.
 * @param state Estado actual.
 * @param event Evento recibido.
 * @returns Estado nuevo (no muta el anterior).
 */
export function applyEvent(state: ThreadState, event: AgentEvent): ThreadState {
  switch (event.event) {
    case "thread.created":
      return { ...state, thread: event.data.thread, running: true, error: null };
    case "thread.item.added":
    case "thread.item.done":
    case "thread.item.replaced": {
      const item = event.data.item;
      return { ...state, items: upsert(state.items, item), lastSeq: Math.max(state.lastSeq, item.seq) };
    }
    case "thread.item.delta":
      return { ...state, items: appendDelta(state.items, event.data.itemId, event.data.delta) };
    case "progress_update":
      return { ...state, progress: { ...state.progress, [event.data.itemId]: { text: event.data.text, percent: event.data.percent } } };
    case "error":
      return { ...state, error: event.data };
    case "done":
      return { ...state, running: false, thread: state.thread ? { ...state.thread, status: event.data.status } : state.thread };
    default:
      return state;
  }
}

/**
 * Estado inicial a partir de la carga completa del hilo.
 * @param thread Resumen del hilo.
 * @param items Ítems en orden.
 */
export function loadedThreadState(thread: ThreadSummary, items: ThreadItem[]): ThreadState {
  return { ...emptyThreadState, thread, items, lastSeq: items.at(-1)?.seq ?? 0, running: thread.status === "running" };
}

/**
 * `true` si quedan generaciones o un turno en curso que justifican reconectar.
 * @param state Estado del hilo.
 */
export function needsLiveUpdates(state: ThreadState): boolean {
  return state.running || state.items.some((item) => item.type === "widget" && item.status === "in_progress");
}
