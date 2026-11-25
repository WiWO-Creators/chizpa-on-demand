/**
 * Puerta de aprobación (`agent_action_requests`): las acciones sensibles quedan
 * pendientes con un widget hasta que el usuario decide. Una aprobación sirve
 * una sola vez y solo para la misma tool con los mismos parámetros.
 */
import { fromHundredths, quote } from "@chizpa/credits";
import { type Database, schema } from "@chizpa/db";
import { AppError, type ApprovalAction, type ApprovalDecision, type ApprovalWidget, type ThreadItem } from "@chizpa/shared";
import { appendItem, toThreadItem, updateItem } from "@chizpa/threads";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { assertManager } from "../auth";
import type { TurnContext } from "./tools";

const { agentActionRequests, threadItems } = schema;

/** Acciones que en la app exigen dueño o admin; aprobarlas aquí también. */
const MANAGER_ONLY_ACTIONS: readonly ApprovalAction[] = ["launch_ad", "disconnect"];

/** Campo que las tools sensibles aceptan para ejecutar con una aprobación. */
export const approvalField = {
  approvalId: z
    .uuid()
    .optional()
    .describe("Id de una aprobación que el usuario ya aceptó para exactamente esta llamada. Omítelo la primera vez."),
};

/** Llamada a una tool: nombre y parámetros sin `approvalId`. */
export interface ToolCall {
  tool: string;
  args: Record<string, unknown>;
}

/** Operación a cobrar, para cotizar antes de reservar. */
export interface SpendItem {
  operation: string;
  units?: number;
}

/** Resultado que ve el modelo mientras espera la decisión. */
export interface ApprovalPending {
  status: "needs_approval";
  requestId: string;
  message: string;
}

/**
 * Serializa con las claves ordenadas para comparar parámetros.
 * @param value Valor JSON.
 */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * Separa `approvalId` del resto de los parámetros de una tool.
 * @param tool Nombre de la tool.
 * @param input Parámetros ya validados.
 */
export function toolCall<T extends { approvalId?: string }>(tool: string, input: T): { call: ToolCall; approvalId?: string } {
  const { approvalId, ...args } = input;
  return { call: { tool, args }, approvalId };
}

/**
 * Registra el pedido y muestra el widget; el turno queda esperando al usuario.
 * @param ctx Contexto del turno.
 * @param action Tipo de acción.
 * @param call Tool y parámetros que se ejecutarán al aprobar.
 * @param summary Qué se aprueba, en una frase.
 * @param credits Gasto estimado, si aplica.
 */
export async function requestApproval(ctx: TurnContext, action: ApprovalAction, call: ToolCall, summary: string, credits?: number): Promise<ApprovalPending> {
  const { db } = ctx.deps;
  const [request] = await db
    .insert(agentActionRequests)
    .values({ threadId: ctx.threadId, kind: action, payload: { tool: call.tool, args: canonical(call.args), summary } })
    .returning({ id: agentActionRequests.id });
  const widget: ApprovalWidget = { kind: "approval", requestId: request!.id, action, summary, tool: call.tool, args: call.args, ...(credits === undefined ? {} : { credits }) };
  // `done`: el stream espera a los widgets en curso; lo pendiente es la falta de `decision`.
  const item = await appendItem(db, ctx.threadId, "widget", { widget }, "done");
  await db.update(agentActionRequests).set({ payload: { tool: call.tool, args: canonical(call.args), summary, itemId: item.id } }).where(eq(agentActionRequests.id, request!.id));
  ctx.state.awaitingInput = true;
  ctx.added(item);
  return {
    status: "needs_approval",
    requestId: request!.id,
    message: `Espera la decisión del usuario. Si aprueba, vuelve a llamar a ${call.tool} con los mismos parámetros y approvalId=${request!.id}.`,
  };
}

/**
 * Marca como usada una aprobación aceptada que coincide con la llamada.
 * @param ctx Contexto del turno.
 * @param approvalId Id recibido de la tool.
 * @param action Tipo de acción esperado.
 * @param call Tool y parámetros actuales.
 * @returns `true` si la aprobación era válida y quedó consumida.
 */
export async function consumeApproval(ctx: TurnContext, approvalId: string, action: ApprovalAction, call: ToolCall): Promise<boolean> {
  const { db } = ctx.deps;
  const [request] = await db
    .select()
    .from(agentActionRequests)
    .where(and(eq(agentActionRequests.id, approvalId), eq(agentActionRequests.threadId, ctx.threadId), eq(agentActionRequests.kind, action), eq(agentActionRequests.status, "approved")));
  if (!request || request.payload.tool !== call.tool || request.payload.args !== canonical(call.args)) return false;
  const used = await db
    .update(agentActionRequests)
    .set({ status: "executed", updatedAt: new Date() })
    .where(and(eq(agentActionRequests.id, approvalId), eq(agentActionRequests.status, "approved")))
    .returning({ id: agentActionRequests.id });
  return used.length > 0;
}

/**
 * Cotiza las operaciones de una llamada en centésimas de crédito.
 * @param db Conexión.
 * @param items Operaciones a cobrar.
 */
export async function quoteSpend(db: Database, items: SpendItem[]): Promise<number> {
  const amounts = await Promise.all(items.map((item) => quote(db, item.operation, item.units ?? 1)));
  return amounts.reduce((sum, amount) => sum + amount, 0);
}

/**
 * Deja pasar el gasto si el turno sigue bajo el umbral o la llamada trae una
 * aprobación válida; si no, pide aprobación.
 * @param ctx Contexto del turno.
 * @param call Tool y parámetros.
 * @param approvalId Aprobación recibida, si hay.
 * @param items Operaciones a cobrar.
 * @param summary Descripción para el usuario.
 * @returns `null` si puede seguir, o el resultado pendiente para el modelo.
 */
export async function spendGate(ctx: TurnContext, call: ToolCall, approvalId: string | undefined, items: SpendItem[], summary: string): Promise<ApprovalPending | null> {
  if (items.length === 0) return null;
  const total = await quoteSpend(ctx.deps.db, items);
  const withinLimit = ctx.state.spentHundredths + total <= ctx.deps.spendApprovalHundredths;
  if (withinLimit || (approvalId && (await consumeApproval(ctx, approvalId, "spend_credits", call)))) {
    ctx.state.spentHundredths += total;
    return null;
  }
  return requestApproval(ctx, "spend_credits", call, summary, fromHundredths(total));
}

/**
 * Registra la decisión del usuario sobre un widget de aprobación.
 * @param db Conexión.
 * @param threadId Hilo.
 * @param itemId Ítem del widget.
 * @param decision Aprobado o rechazado.
 * @param userId Quién decide.
 * @param role Rol de quien decide en el equipo.
 * @returns Ítem actualizado y el mensaje que inicia el turno siguiente.
 * @throws AppError NOT_FOUND si el widget no es una aprobación del hilo; CONFLICT si ya se decidió; FORBIDDEN si aprobar exige rol de administración y no lo tiene.
 */
export async function decideApproval(
  db: Database,
  threadId: string,
  itemId: string,
  decision: ApprovalDecision,
  userId: string,
  role: string,
): Promise<{ item: ThreadItem | null; text: string }> {
  const [row] = await db.select().from(threadItems).where(and(eq(threadItems.id, itemId), eq(threadItems.threadId, threadId)));
  const payload = row ? toThreadItem(row).payload : null;
  const widget = payload && "widget" in payload ? payload.widget : null;
  if (!widget || widget.kind !== "approval") throw new AppError("NOT_FOUND", "Aprobación inexistente.");
  if (decision === "approved" && MANAGER_ONLY_ACTIONS.includes(widget.action)) assertManager(role);
  const decided = await db
    .update(agentActionRequests)
    .set({ status: decision, decidedBy: userId, decidedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(agentActionRequests.id, widget.requestId), eq(agentActionRequests.threadId, threadId), eq(agentActionRequests.status, "pending")))
    .returning({ id: agentActionRequests.id });
  if (decided.length === 0) throw new AppError("CONFLICT", "La aprobación ya fue decidida.");
  const item = await updateItem(db, itemId, { widget: { ...widget, decision } }, "done");
  const text = decision === "approved" ? `Apruebo (approvalId ${widget.requestId}): ${widget.summary}` : `No apruebo: ${widget.summary}`;
  return { item, text };
}
