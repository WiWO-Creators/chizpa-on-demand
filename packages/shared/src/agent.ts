/**
 * Contrato entre la UI y `apps/agent`: ítems del hilo, eventos SSE, widgets y
 * cuerpos de las peticiones. Ver docs/plataforma/06-agente.md.
 */
import { z } from "zod";
import { type Pillar, pillars } from "./brands";

export const MAX_MESSAGE_CHARS = 8_000;
export const MAX_ATTACHMENTS = 6;

/** Adjunto de un mensaje: asset de la librería o subida propia. */
export const attachmentSchema = z.object({
  kind: z.enum(["asset", "upload"]),
  id: z.uuid(),
});
export type Attachment = z.infer<typeof attachmentSchema>;

/** Cuerpo de un mensaje del usuario (nuevo hilo o hilo existente). */
export const userMessageInputSchema = z.object({
  text: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
  quotedText: z.string().max(MAX_MESSAGE_CHARS).optional(),
  attachments: z.array(attachmentSchema).max(MAX_ATTACHMENTS).default([]),
  /** Parámetros del wizard de Create content, pasados tal cual a las tools. */
  inferenceOptions: z.record(z.string(), z.unknown()).optional(),
});
export type UserMessageInput = z.infer<typeof userMessageInputSchema>;

/** Prefijo de `threads.origin` del primer chat guiado tras el onboarding. */
const FIRST_CHAT_ORIGIN = "onboarding:";

/** Cuerpo de un hilo nuevo; `firstChatPillar` lo marca como el primer chat guiado por pilar. */
export const newThreadInputSchema = userMessageInputSchema.extend({
  firstChatPillar: z.enum(pillars).optional(),
});
export type NewThreadInput = z.infer<typeof newThreadInputSchema>;

/**
 * Origen del hilo según cómo se creó.
 * @param pillar Pilar del primer chat guiado, si corresponde.
 * @returns `onboarding:<pilar>` o `chat`.
 */
export function threadOrigin(pillar: Pillar | undefined): string {
  return pillar ? `${FIRST_CHAT_ORIGIN}${pillar}` : "chat";
}

/**
 * Pilar del primer chat guiado a partir del origen del hilo.
 * @param origin Valor de `threads.origin`.
 * @returns El pilar o null si el hilo no es el primer chat.
 */
export function firstChatPillar(origin: string): Pillar | null {
  if (!origin.startsWith(FIRST_CHAT_ORIGIN)) return null;
  const pillar = origin.slice(FIRST_CHAT_ORIGIN.length);
  return (pillars as readonly string[]).includes(pillar) ? (pillar as Pillar) : null;
}

/** Respuesta a un `structured_input` de `ask_user`. */
export const structuredInputSchema = z.object({
  itemId: z.uuid(),
  answers: z.object({ values: z.array(z.string().max(500)).max(20), skipped: z.boolean().default(false) }),
});
export type StructuredInput = z.infer<typeof structuredInputSchema>;

/** Acción de servidor disparada desde un widget. */
export const widgetActionSchema = z.object({
  itemId: z.uuid(),
  type: z.string().regex(/^chizpa\.[a-z_.]+$/),
  payload: z.record(z.string(), z.unknown()).default({}),
});
export type WidgetAction = z.infer<typeof widgetActionSchema>;

export const resumeSchema = z.object({ afterSeq: z.number().int().min(0) });

/* ---------- Widgets ---------- */

/** Acción de un botón: `client` la resuelve la UI, `server` va a `/actions`. */
export const widgetClickSchema = z.object({
  type: z.string(),
  handler: z.enum(["client", "server"]),
  payload: z.record(z.string(), z.unknown()).default({}),
});

export type WidgetNode =
  | { type: "Card" | "Row" | "Col"; children: WidgetNode[]; gap?: number }
  | { type: "Title" | "Text" | "Caption" | "Markdown"; value: string }
  | { type: "Badge"; label: string; tone?: "neutral" | "success" | "warning" | "danger" }
  | { type: "Image"; src: string; alt: string; aspectRatio?: string }
  | { type: "Button"; label: string; variant?: "primary" | "outline" | "gradient"; onClickAction: z.infer<typeof widgetClickSchema> }
  | { type: "Spacer" };

export const widgetNodeSchema: z.ZodType<WidgetNode> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z.object({ type: z.enum(["Card", "Row", "Col"]), children: z.array(widgetNodeSchema), gap: z.number().optional() }),
    z.object({ type: z.enum(["Title", "Text", "Caption", "Markdown"]), value: z.string() }),
    z.object({ type: z.literal("Badge"), label: z.string(), tone: z.enum(["neutral", "success", "warning", "danger"]).optional() }),
    z.object({ type: z.literal("Image"), src: z.string(), alt: z.string(), aspectRatio: z.string().optional() }),
    z.object({
      type: z.literal("Button"),
      label: z.string(),
      variant: z.enum(["primary", "outline", "gradient"]).optional(),
      onClickAction: widgetClickSchema,
    }),
    z.object({ type: z.literal("Spacer") }),
  ]),
);

/** Estado de un asset tal como se muestra en el hilo (lo actualiza el worker). */
export interface AssetSnapshot {
  id: string;
  type: "image" | "carousel" | "video" | "email" | "blog";
  status: "pending" | "processing" | "ready" | "failed";
  title?: string;
  url?: string;
  thumbUrl?: string;
  width?: number;
  height?: number;
  aspectRatio?: string;
  /** Duración de un video. */
  durationMs?: number;
  error?: string;
}

/** Widgets compuestos que arma el servidor y la UI dibuja con componentes propios. */
export type CompositeWidget =
  | { kind: "asset.preview"; assets: AssetSnapshot[] }
  | { kind: "topup"; required: number; available: number }
  | { kind: "connect"; platform: string }
  | { kind: "assets.request"; message: string; assetType: AssetRequestType; max: number }
  | ApprovalWidget;

/** Acciones que el agente solo ejecuta con la aprobación explícita del usuario. */
export const APPROVAL_ACTIONS = ["spend_credits", "disconnect", "launch_ad"] as const;
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];
export const APPROVAL_DECISIONS = ["approved", "rejected"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

/** Pedido de aprobación: queda pendiente hasta que el usuario decide. */
export interface ApprovalWidget {
  kind: "approval";
  requestId: string;
  action: ApprovalAction;
  summary: string;
  /** Llamada que se repite al aprobar; queda en el historial del modelo. */
  tool: string;
  args: Record<string, unknown>;
  /** Gasto estimado, en créditos, para `spend_credits`. */
  credits?: number;
  decision?: ApprovalDecision;
}

/** Acción de widget que decide una aprobación (`chizpa.approval.decide`). */
export const APPROVAL_DECIDE_ACTION = "chizpa.approval.decide";
export const approvalDecisionSchema = z.object({ decision: z.enum(APPROVAL_DECISIONS) });

/** Tipo de asset que pide `ask_user_for_assets`. */
export type AssetRequestType = "image" | "video" | "any";

/** Adjunto ya validado por el agente: asset de la marca con su tipo. */
export interface StoredAttachment extends Attachment {
  assetType?: AssetSnapshot["type"];
  title?: string;
}

/* ---------- Ítems ---------- */

export type ItemStatus = "in_progress" | "done";

export interface UserMessagePayload {
  text: string;
  quotedText?: string;
  attachments: StoredAttachment[];
}
export interface AssistantMessagePayload {
  text: string;
}
export interface TaskPayload {
  title: string;
  statusIndicator: "loading" | "complete" | "error";
  detail?: string;
}
export interface StructuredInputPayload {
  question: string;
  options: string[];
  multiple: boolean;
  allowSkip: boolean;
  answers?: StructuredInput["answers"];
}
export interface WidgetPayload {
  widget: CompositeWidget | { kind: "tree"; root: WidgetNode };
}

export interface PayloadByType {
  user_message: UserMessagePayload;
  assistant_message: AssistantMessagePayload;
  task: TaskPayload;
  structured_input: StructuredInputPayload;
  widget: WidgetPayload;
}
export type ThreadItemKind = keyof PayloadByType;

export type ThreadItem = {
  [K in ThreadItemKind]: { id: string; threadId: string; seq: number; type: K; status: ItemStatus; payload: PayloadByType[K]; createdAt: string };
}[ThreadItemKind];

export interface ThreadSummary {
  id: string;
  brandId: string;
  title: string;
  status: "idle" | "running" | "awaiting_input" | "stopped" | "error";
  lastItemAt: string | null;
}

/* ---------- Eventos SSE ---------- */

export interface AgentEvents {
  "thread.created": { thread: ThreadSummary };
  "thread.item.added": { item: ThreadItem };
  "thread.item.delta": { itemId: string; delta: string };
  "thread.item.done": { item: ThreadItem };
  "thread.item.replaced": { item: ThreadItem };
  progress_update: { itemId: string; text: string; percent?: number };
  "credits.updated": { available: number; reserved: number };
  error: { code: string; message: string; retryable: boolean };
  done: { status: ThreadSummary["status"] };
}
export type AgentEventName = keyof AgentEvents;
export type AgentEvent = { [K in AgentEventName]: { event: K; data: AgentEvents[K] } }[AgentEventName];

/* ---------- Token ---------- */

export const AGENT_TOKEN_TTL_SECONDS = 300;
export const AGENT_TOKEN_AUDIENCE = "chizpa-agent";

/** Claims del token corto que `apps/app` firma para `apps/agent`. */
export const agentTokenClaimsSchema = z.object({
  sub: z.string().min(1),
  teamId: z.string().min(1),
  brandId: z.uuid(),
  /** `true` si el staff está impersonando al usuario: el agente rechaza aprobar, lanzar ads y borrar hilos. */
  imp: z.boolean().optional(),
});
export type AgentTokenClaims = z.infer<typeof agentTokenClaimsSchema>;
