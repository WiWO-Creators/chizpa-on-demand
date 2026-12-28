/**
 * Un turno del agente: cobra el mensaje, llama al modelo con streaming,
 * persiste cada ítem y emite los eventos al hub. Corre independiente del
 * stream HTTP: si el cliente se desconecta, el turno termina igual y el
 * cliente se pone al día con `/resume`.
 */
import { balanceOf, capture, fromHundredths, release, reserve } from "@chizpa/credits";
import { AppError, firstChatPillar, type ThreadItem, type ThreadSummary } from "@chizpa/shared";
import { appendItem, recentItems, setThreadStatus, updateItem } from "@chizpa/threads";
import { hasToolCall, isStepCount, streamText, type LanguageModel } from "ai";
import type { AgentDeps } from "../deps";
import { HISTORY_LIMIT, loadBrandContext, systemPrompt, threadOrigin, toModelMessages } from "./prompt";
import { createTools, type TurnContext } from "./tools";
import { toolsForOrigin } from "./untrusted";

export const MAX_STEPS = 12;

export interface TurnInput {
  threadId: string;
  userId: string;
  brandId: string;
  /** Ítem `user_message` que origina el turno (referencia idempotente del cobro). */
  userItemId: string;
}

/** Estado del stream de texto en curso dentro del turno. */
interface TextState {
  item: ThreadItem | null;
  text: string;
}

/**
 * Persiste el texto acumulado del asistente y lo cierra.
 * @returns `true` si había un mensaje abierto.
 */
async function closeText(deps: AgentDeps, threadId: string, state: TextState): Promise<boolean> {
  if (!state.item) return false;
  const done = await updateItem(deps.db, state.item.id, { text: state.text }, "done");
  if (done) deps.hub.emit(threadId, { event: "thread.item.done", data: { item: done } });
  state.item = null;
  state.text = "";
  return true;
}

/**
 * Consume el stream de un modelo y lo refleja en el hilo.
 * @returns `true` si emitió algo (para decidir si corresponde el fallback).
 * @throws El error del modelo, marcado con `produced` si ya hubo salida.
 */
async function consume(ctx: TurnContext, model: LanguageModel, signal: AbortSignal): Promise<boolean> {
  const { deps, threadId } = ctx;
  const items = await recentItems(deps.db, threadId, HISTORY_LIMIT);
  const result = streamText({
    model,
    system: await systemPrompt(deps.db, ctx.brand, { firstChatPillar: ctx.firstChatPillar }),
    messages: toModelMessages(items),
    tools: toolsForOrigin(createTools(ctx), ctx.origin),
    // Un pedido de aprobación también deja el turno esperando al usuario.
    stopWhen: [isStepCount(MAX_STEPS), hasToolCall("ask_user"), hasToolCall("ask_user_for_assets"), () => ctx.state.awaitingInput],
    abortSignal: signal,
  });
  const text: TextState = { item: null, text: "" };
  const tasks = new Map<string, ThreadItem>();
  let produced = false;
  try {
    for await (const part of result.stream) {
      switch (part.type) {
        case "text-start": {
          produced = true;
          text.item = await appendItem(deps.db, threadId, "assistant_message", { text: "" }, "in_progress");
          ctx.added(text.item);
          break;
        }
        case "text-delta": {
          if (!text.item) break;
          text.text += part.text;
          deps.hub.emit(threadId, { event: "thread.item.delta", data: { itemId: text.item.id, delta: part.text } });
          break;
        }
        case "text-end":
          await closeText(deps, threadId, text);
          break;
        case "tool-call": {
          produced = true;
          if (part.toolName === "ask_user" || part.toolName === "ask_user_for_assets") break;
          const task = await appendItem(deps.db, threadId, "task", { title: part.toolName, statusIndicator: "loading" }, "in_progress");
          tasks.set(part.toolCallId, task);
          ctx.added(task);
          break;
        }
        case "tool-result":
        case "tool-error":
          await settleTask(deps, threadId, tasks.get(part.toolCallId), part.type === "tool-error" ? String(part.error) : undefined);
          break;
        case "error":
          throw part.error;
        default:
          break;
      }
    }
  } catch (error) {
    await closeText(deps, threadId, text);
    throw Object.assign(error instanceof Error ? error : new Error(String(error)), { produced });
  }
  await closeText(deps, threadId, text);
  return produced;
}

/** Marca una tarea de tool como completa o fallida. */
async function settleTask(deps: AgentDeps, threadId: string, task: ThreadItem | undefined, error?: string): Promise<void> {
  if (!task || task.type !== "task") return;
  const updated = await updateItem(deps.db, task.id, { ...task.payload, statusIndicator: error ? "error" : "complete", detail: error?.slice(0, 300) }, "done");
  if (updated) deps.hub.emit(threadId, { event: "thread.item.replaced", data: { item: updated } });
}

/**
 * Prueba los modelos en orden; pasa al siguiente solo si el anterior falló
 * antes de emitir nada (así el usuario no ve respuestas duplicadas).
 */
async function runModels(ctx: TurnContext, signal: AbortSignal): Promise<void> {
  const { models } = ctx.deps;
  for (const [index, model] of models.entries()) {
    try {
      await consume(ctx, model, signal);
      return;
    } catch (error) {
      const produced = (error as { produced?: boolean }).produced === true;
      if (signal.aborted || produced || index === models.length - 1) throw error;
      ctx.deps.log.warn({ err: error, model: index }, "falló el modelo; probando el siguiente");
    }
  }
}

/** Publica el saldo del equipo a todos sus streams. */
async function publishCredits(deps: AgentDeps, teamId: string): Promise<void> {
  const balance = await balanceOf(deps.db, teamId);
  deps.hub.emitTeam(teamId, { event: "credits.updated", data: { available: fromHundredths(balance.availableHundredths), reserved: fromHundredths(balance.reservedHundredths) } });
}

/**
 * Reserva el costo del mensaje. Sin saldo, muestra el widget de recarga.
 * @returns El id de la reserva, o `null` si no alcanzó.
 */
async function chargeMessage(ctx: TurnContext, userItemId: string): Promise<string | null> {
  try {
    const reservation = await reserve(ctx.deps.db, { teamId: ctx.brand.teamId, operation: "chat_message", ref: `turn:${userItemId}`, userId: ctx.userId });
    return reservation.id;
  } catch (error) {
    if (!(error instanceof AppError && error.code === "CREDITS_INSUFFICIENT")) throw error;
    const details = error.details as { requiredHundredths: number; availableHundredths: number };
    const item = await appendItem(ctx.deps.db, ctx.threadId, "widget", {
      widget: { kind: "topup", required: fromHundredths(details.requiredHundredths), available: fromHundredths(details.availableHundredths) },
    });
    ctx.added(item);
    return null;
  }
}

/**
 * Ejecuta un turno completo y deja el hilo en su estado final.
 * @param deps Dependencias.
 * @param input Hilo, usuario y mensaje.
 * @param signal Señal de cancelación (botón detener).
 * @returns Estado final del hilo.
 */
export async function runTurn(deps: AgentDeps, input: TurnInput, signal: AbortSignal): Promise<ThreadSummary["status"]> {
  const [brand, origin] = await Promise.all([loadBrandContext(deps.db, input.brandId), threadOrigin(deps.db, input.threadId)]);
  const ctx: TurnContext = {
    deps,
    threadId: input.threadId,
    userId: input.userId,
    brand,
    origin,
    firstChatPillar: firstChatPillar(origin),
    state: { awaitingInput: false, spentHundredths: 0 },
    added: (item) => deps.hub.emit(input.threadId, { event: "thread.item.added", data: { item } }),
  };
  await setThreadStatus(deps.db, input.threadId, "running");
  const reservationId = await chargeMessage(ctx, input.userItemId);
  let status: ThreadSummary["status"] = "idle";
  if (reservationId) status = await execute(ctx, reservationId, signal);
  await setThreadStatus(deps.db, input.threadId, status);
  await publishCredits(deps, brand.teamId);
  deps.hub.emit(input.threadId, { event: "done", data: { status } });
  return status;
}

/** Corre los modelos y liquida el cobro según el resultado. */
async function execute(ctx: TurnContext, reservationId: string, signal: AbortSignal): Promise<ThreadSummary["status"]> {
  try {
    await runModels(ctx, signal);
    await capture(ctx.deps.db, reservationId);
    if (signal.aborted) return "stopped";
    return ctx.state.awaitingInput ? "awaiting_input" : "idle";
  } catch (error) {
    if (signal.aborted) {
      await capture(ctx.deps.db, reservationId);
      return "stopped";
    }
    await release(ctx.deps.db, reservationId);
    ctx.deps.log.error({ err: error, threadId: ctx.threadId }, "falló el turno");
    ctx.deps.hub.emit(ctx.threadId, { event: "error", data: { code: "PROVIDER_FAILED", message: "El agente no pudo responder. Intenta de nuevo.", retryable: true } });
    return "error";
  }
}
