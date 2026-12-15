/**
 * Herramientas del agente. Las de generación reservan créditos por asset,
 * crean el widget de vista previa y encolan el trabajo para el worker; el
 * resultado llega luego por Redis (`progress:{threadId}`).
 */
import { ASPECT_RATIOS, imageTranslationPrompt, TRANSLATION_LANGUAGE_CODES, type TranslationLanguage, VIDEO_ASPECT_RATIOS } from "@chizpa/ai";
import { balanceOf, fromHundredths, release, reserve } from "@chizpa/credits";
import { schema, settleCarousel } from "@chizpa/db";
import { assetJobId } from "@chizpa/jobs";
import {
  connectedAccount,
  createScheduledTask,
  createSeoArticle,
  createSocialPost,
  getSeoConnection,
  listArticlesInRange,
  listPostsInRange,
  listScheduledTasks,
  listTaskRuns,
  type ScheduledTaskRow,
  updateScheduledTask,
} from "@chizpa/publishing";
import {
  AppError,
  type AssetSnapshot,
  calendarRangeSchema,
  createScheduledTaskSchema,
  createSeoArticleSchema,
  createSocialPostSchema,
  isSchedulable,
  MAX_ATTACHMENTS,
  type Pillar,
  REVISION_PROMPT_MAX_CHARS,
  socialPlatformSchema,
  type ThreadItem,
  UGC_ACTOR_IDS,
  UGC_ASPECT_RATIOS,
  UGC_SCRIPT_MAX_CHARS,
  updateScheduledTaskSchema,
} from "@chizpa/shared";
import { appendItem, updateAssetInWidget } from "@chizpa/threads";
import { tool, type ToolSet } from "ai";
import { and, desc, eq, ilike, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import type { AgentDeps } from "../deps";
import { adsTools } from "./ads-tools";
import { approvalField, spendGate, type ToolCall, toolCall } from "./approvals";
import { helpTools } from "./help-tools";
import { integrationTools } from "./integration-tools";
import { memoryTools } from "./memory-tools";
import type { BrandContext } from "./prompt";
import { seoTools } from "./seo-tools";
import { urlTools } from "./url-tools";

const { creativeAssets, carouselSlides, brandDna } = schema;

export const MAX_IMAGES_PER_CALL = 4;
const MAX_REFERENCES = 4;
const MIN_CAROUSEL_SLIDES = 2;
const MAX_CAROUSEL_SLIDES = 10;
const SEARCH_LIMIT = 12;
const PROMPT_PREVIEW_CHARS = 200;
/** Conexiones que no son redes sociales; cualquier red social conocida por el registro también se acepta. */
export const CONNECT_NON_SOCIAL = ["meta_ads", "wordpress", "shopify"] as const;

export interface TurnContext {
  deps: AgentDeps;
  threadId: string;
  userId: string;
  brand: BrandContext;
  /** `threads.origin` del hilo: `chat`, `scheduled_task`, primer chat… */
  origin: string;
  /** Pilar del primer chat guiado tras el onboarding; null u omitido en hilos normales. */
  firstChatPillar?: Pillar | null;
  /**
   * `awaitingInput` se marca cuando el agente pide datos o una aprobación y el
   * turno debe esperar al usuario; `spentHundredths` acumula el gasto del turno.
   */
  state: { awaitingInput: boolean; spentHundredths: number };
  /** Avisa a los streams abiertos de un ítem nuevo. */
  added(item: ThreadItem): void;
}

type AssetType = "image" | "video" | "email" | "blog";
type AssetRow = typeof creativeAssets.$inferSelect;
interface GenerationSpec {
  assetType: AssetType;
  operation: string;
  prompt: string;
  aspectRatio?: string;
  title?: string;
  /** Unidades a cobrar (segundos en operaciones por segundo). */
  units?: number;
  /** Video: duración pedida e imagen inicial opcional. */
  durationSeconds?: number;
  imageAssetId?: string | null;
  /** Video: frame final de la transición (requiere `imageAssetId`). */
  lastImageAssetId?: string | null;
  /** Subtítulos sobre un video existente (`generation_method = captions`). */
  captions?: { sourceAssetId: string; language: string };
  /** Recorte de un video existente (`generation_method = trim`). */
  trim?: { sourceAssetId: string; startSeconds: number; endSeconds: number };
  /** Traducción de un asset existente (`generation_method = translate`). */
  translation?: { sourceAssetId: string; language: string };
  /** Revisión por prompt de un email existente (`generation_method = revision`). */
  revision?: { sourceAssetId: string; instructions: string };
  /** AI UGC: actor del catálogo, guion literal y producto opcional. */
  ugc?: { actorId: string; script: string; productAssetId: string | null };
}

/** Llamada de una tool que gasta créditos, con su aprobación si la trae. */
interface SpendRequest {
  call: ToolCall;
  approvalId?: string;
  /** Qué se aprueba, para el widget. */
  summary: string;
}

/**
 * Arma el pedido de gasto de una tool a partir de sus parámetros.
 * @param tool Nombre de la tool.
 * @param input Parámetros validados, con `approvalId` opcional.
 * @param summary Descripción para el usuario.
 */
function spendRequest<T extends { approvalId?: string }>(tool: string, input: T, summary: string): SpendRequest {
  return { ...toolCall(tool, input), summary };
}

/** Resultado que ve el modelo cuando no hay saldo. */
const NO_CREDITS = { status: "insufficient_credits", message: "El usuario no tiene créditos suficientes; ya se le mostró cómo recargar." } as const;

/**
 * Reserva créditos para cada asset. Si no alcanza, deshace lo reservado y
 * devuelve el monto que faltaba para mostrar el widget de recarga.
 */
async function reserveEach(ctx: TurnContext, assets: AssetRow[], specs: GenerationSpec[]) {
  const reservations: { assetId: string; id: string }[] = [];
  try {
    for (const [i, asset] of assets.entries()) {
      const { operation, units } = specs[i]!;
      const reservation = await reserve(ctx.deps.db, { teamId: ctx.brand.teamId, operation, units, ref: `asset:${asset.id}`, userId: ctx.userId });
      reservations.push({ assetId: asset.id, id: reservation.id });
    }
    return { reservations };
  } catch (error) {
    if (!(error instanceof AppError && error.code === "CREDITS_INSUFFICIENT")) throw error;
    await Promise.all(reservations.map((r) => release(ctx.deps.db, r.id)));
    const unit = Number((error.details as { requiredHundredths?: number } | undefined)?.requiredHundredths ?? 0);
    return { insufficientHundredths: unit * assets.length };
  }
}

/** Muestra el widget de recarga con el saldo actual. */
async function showTopup(ctx: TurnContext, requiredHundredths: number): Promise<void> {
  const balance = await balanceOf(ctx.deps.db, ctx.brand.teamId);
  const item = await appendItem(ctx.deps.db, ctx.threadId, "widget", {
    widget: { kind: "topup", required: fromHundredths(requiredHundredths), available: fromHundredths(balance.availableHundredths) },
  });
  ctx.added(item);
}

/** Encola el job del asset; si Redis falla, marca el asset fallido y libera. */
async function enqueue(ctx: TurnContext, asset: AssetRow, reservationId: string, itemId: string, spec: GenerationSpec, references: string[]) {
  const base = { assetId: asset.id, reservationId, teamId: ctx.brand.teamId, brandId: ctx.brand.id, threadId: ctx.threadId, itemId };
  const options = { jobId: assetJobId(asset.id) };
  try {
    if (spec.assetType === "image") {
      await ctx.deps.queues.image.add("generate", { ...base, prompt: spec.prompt, aspectRatio: spec.aspectRatio ?? "1:1", referenceAssetIds: references }, options);
    } else if (spec.assetType === "video" && spec.translation) {
      await ctx.deps.queues.video.add("generate", { ...base, kind: "translate", ...spec.translation }, options);
    } else if (spec.assetType === "video" && spec.captions) {
      await ctx.deps.queues.video.add("generate", { ...base, kind: "captions", ...spec.captions }, options);
    } else if (spec.assetType === "video" && spec.trim) {
      await ctx.deps.queues.video.add("generate", { ...base, kind: "trim", ...spec.trim }, options);
    } else if (spec.assetType === "video" && spec.ugc) {
      const ugc = { kind: "ugc" as const, ...spec.ugc, aspectRatio: spec.aspectRatio ?? "9:16", durationSeconds: spec.durationSeconds ?? 8 };
      await ctx.deps.queues.video.add("generate", { ...base, ...ugc }, options);
    } else if (spec.assetType === "video") {
      const video = { kind: "generate" as const, prompt: spec.prompt, aspectRatio: spec.aspectRatio ?? "9:16", durationSeconds: spec.durationSeconds ?? 5, imageAssetId: spec.imageAssetId ?? null, lastImageAssetId: spec.lastImageAssetId ?? null };
      await ctx.deps.queues.video.add("generate", { ...base, ...video }, options);
    } else {
      const text = { kind: spec.assetType, request: spec.prompt, translation: spec.translation ?? null, revision: spec.revision ?? null };
      await ctx.deps.queues.text.add("generate", { ...base, ...text }, options);
    }
  } catch (error) {
    ctx.deps.log.error({ err: error, assetId: asset.id }, "no se pudo encolar la generación");
    await release(ctx.deps.db, reservationId).catch(() => undefined);
    await ctx.deps.db.update(creativeAssets).set({ status: "failed", error: "No se pudo encolar" }).where(eq(creativeAssets.id, asset.id));
    await updateAssetInWidget(ctx.deps.db, itemId, { id: asset.id, type: spec.assetType, status: "failed", error: "No se pudo encolar" });
  }
}

/** Parámetros de generación que se guardan con el asset. */
function generationParams(spec: GenerationSpec, references: string[]): Record<string, unknown> {
  if (spec.translation) return { ...spec.translation };
  if (spec.revision) return { ...spec.revision };
  if (spec.captions) return { ...spec.captions };
  if (spec.trim) return { ...spec.trim };
  if (spec.ugc) return { ...spec.ugc, durationSeconds: spec.durationSeconds };
  if (spec.assetType === "video") return { durationSeconds: spec.durationSeconds, imageAssetId: spec.imageAssetId ?? null, lastImageAssetId: spec.lastImageAssetId ?? null };
  return { referenceAssetIds: references };
}

/** Método de creación que se guarda con el asset (`chat` por defecto). */
function generationMethod(spec: GenerationSpec): string | undefined {
  if (spec.translation) return "translate";
  if (spec.revision) return "revision";
  if (spec.captions) return "captions";
  if (spec.trim) return "trim";
  if (spec.lastImageAssetId) return "first_last_frame";
  return spec.ugc ? "ugc" : undefined;
}

/**
 * Crea assets pendientes, reserva créditos, agrega el widget y encola.
 * @param ctx Contexto del turno.
 * @param gate Llamada original, para la puerta de aprobación del gasto.
 * @param specs Un elemento por asset.
 * @param references Assets de referencia (solo imágenes).
 * @returns Resumen para el modelo, o el pedido de aprobación pendiente.
 */
async function startGeneration(ctx: TurnContext, gate: SpendRequest, specs: GenerationSpec[], references: string[] = []) {
  const { db } = ctx.deps;
  const pending = await spendGate(ctx, gate.call, gate.approvalId, specs, gate.summary);
  if (pending) return pending;
  const assets = await db
    .insert(creativeAssets)
    .values(
      specs.map((spec) => ({
        brandId: ctx.brand.id,
        teamId: ctx.brand.teamId,
        createdBy: ctx.userId,
        assetType: spec.assetType,
        title: spec.title ?? null,
        prompt: spec.prompt,
        aspectRatio: spec.aspectRatio ?? null,
        sourceThreadId: ctx.threadId,
        generationMethod: generationMethod(spec),
        generationParams: generationParams(spec, references),
      })),
    )
    .returning();
  const outcome = await reserveEach(ctx, assets, specs);
  if (!outcome.reservations) {
    await db.delete(creativeAssets).where(inArray(creativeAssets.id, assets.map((a) => a.id)));
    await showTopup(ctx, outcome.insufficientHundredths);
    return NO_CREDITS;
  }
  const snapshots: AssetSnapshot[] = assets.map((a) => ({ id: a.id, type: a.assetType, status: "pending", aspectRatio: a.aspectRatio ?? undefined, title: a.title ?? undefined }));
  const item = await appendItem(db, ctx.threadId, "widget", { widget: { kind: "asset.preview", assets: snapshots } }, "in_progress");
  ctx.added(item);
  await Promise.all(assets.map((asset, i) => enqueue(ctx, asset, outcome.reservations[i]!.id, item.id, specs[i]!, references)));
  return { status: "queued", assetIds: assets.map((a) => a.id) };
}

/** Slide pedida al agente: imagen existente de la Library o una nueva. */
type CarouselSlideInput = { assetId: string } | { prompt: string };

/**
 * Crea el carrusel y sus slides, cobra solo las slides nuevas y encola su
 * generación. Si todas reutilizan imágenes, queda listo al instante.
 * @param ctx Contexto del turno.
 * @param input Caption compartido, formato y slides en orden.
 * @returns Resumen para el modelo.
 */
async function startCarousel(ctx: TurnContext, gate: SpendRequest, input: { caption: string; aspectRatio: string; slides: CarouselSlideInput[] }) {
  const { db } = ctx.deps;
  const reused = input.slides.flatMap((slide) => ("assetId" in slide ? [slide.assetId] : []));
  const valid = new Set(await validReferences(ctx, reused));
  if (reused.some((id) => !valid.has(id))) return { status: "error", code: "INVALID_IMAGE", message: "Alguna imagen no existe en la Library de la marca o no está lista." };
  const newSlides = input.slides.filter((slide) => "prompt" in slide).map(() => ({ operation: "chat_image" }));
  const pending = await spendGate(ctx, gate.call, gate.approvalId, newSlides, gate.summary);
  if (pending) return pending;

  const owner = { brandId: ctx.brand.id, teamId: ctx.brand.teamId, createdBy: ctx.userId, sourceThreadId: ctx.threadId };
  const [carousel] = await db
    .insert(creativeAssets)
    .values({ ...owner, assetType: "carousel", title: input.caption.slice(0, 80), prompt: input.caption, aspectRatio: input.aspectRatio, generationParams: { caption: input.caption } })
    .returning();
  const prompts = input.slides.flatMap((slide) => ("prompt" in slide ? [slide.prompt] : []));
  const fresh = prompts.length
    ? await db.insert(creativeAssets).values(prompts.map((prompt) => ({ ...owner, assetType: "image" as const, prompt, aspectRatio: input.aspectRatio, isLibraryVisible: false }))).returning()
    : [];
  const outcome = await reserveEach(ctx, fresh, fresh.map((asset) => ({ assetType: "image", operation: "chat_image", prompt: asset.prompt ?? "" })));
  if (!outcome.reservations) {
    await db.delete(creativeAssets).where(inArray(creativeAssets.id, [carousel!.id, ...fresh.map((a) => a.id)]));
    await showTopup(ctx, outcome.insufficientHundredths);
    return NO_CREDITS;
  }
  const freshIds = fresh.map((asset) => asset.id);
  let next = 0;
  const slideIds = input.slides.map((slide) => ("assetId" in slide ? slide.assetId : freshIds[next++]!));
  await db.insert(carouselSlides).values(slideIds.map((imageAssetId, position) => ({ assetId: carousel!.id, position, imageAssetId })));

  const ready = fresh.length === 0 ? await settleCarousel(db, carousel!.id) : null;
  const snapshot: AssetSnapshot = { id: carousel!.id, type: "carousel", status: ready ? "ready" : "pending", aspectRatio: input.aspectRatio, title: carousel!.title ?? undefined };
  const item = await appendItem(db, ctx.threadId, "widget", { widget: { kind: "asset.preview", assets: [snapshot] } }, ready ? "done" : "in_progress");
  ctx.added(item);
  const target = { assetId: carousel!.id, threadId: ctx.threadId, itemId: item.id };
  await Promise.all(
    fresh.map((asset, i) => {
      const job = { assetId: asset.id, reservationId: outcome.reservations[i]!.id, teamId: ctx.brand.teamId, brandId: ctx.brand.id, threadId: null, itemId: null, prompt: asset.prompt ?? "", aspectRatio: input.aspectRatio, referenceAssetIds: [], carousel: target };
      return ctx.deps.queues.image.add("generate", job, { jobId: assetJobId(asset.id) });
    }),
  );
  return { status: ready ? "ready" : "queued", carouselId: carousel!.id, newSlides: fresh.length, reusedSlides: reused.length };
}

/**
 * Revisa un email listo de la marca según las instrucciones, creando uno
 * nuevo y conservando el original.
 * @param ctx Contexto del turno.
 * @param gate Llamada original, para la puerta de aprobación del gasto.
 * @param assetId Email de origen.
 * @param instructions Cambios pedidos.
 * @returns Resumen para el modelo.
 */
async function startEmailRevision(ctx: TurnContext, gate: SpendRequest, assetId: string, instructions: string) {
  const [source] = await ctx.deps.db
    .select()
    .from(creativeAssets)
    .where(and(eq(creativeAssets.id, assetId), eq(creativeAssets.brandId, ctx.brand.id), eq(creativeAssets.status, "ready"), isNull(creativeAssets.deletedAt)));
  if (!source) return { status: "error", code: "INVALID_ASSET", message: "El asset no existe en la Library de la marca o no está listo." };
  if (source.assetType !== "email") return { status: "error", code: "UNSUPPORTED", message: "Solo se revisan emails." };
  const revision = { sourceAssetId: source.id, instructions };
  return startGeneration(ctx, gate, [{ assetType: "email", operation: "email_concept", prompt: instructions, title: source.title ?? undefined, revision }]);
}

const TRANSLATABLE_TYPES = ["image", "video", "email", "blog"] as const;

/**
 * Traduce un asset listo de la marca encolando una generación nueva.
 * @param ctx Contexto del turno.
 * @param gate Llamada original, para la puerta de aprobación del gasto.
 * @param assetId Asset de origen.
 * @param language Idioma de destino.
 * @returns Resumen para el modelo.
 */
async function startTranslation(ctx: TurnContext, gate: SpendRequest, assetId: string, language: TranslationLanguage) {
  const [source] = await ctx.deps.db
    .select()
    .from(creativeAssets)
    .where(and(eq(creativeAssets.id, assetId), eq(creativeAssets.brandId, ctx.brand.id), eq(creativeAssets.status, "ready"), isNull(creativeAssets.deletedAt)));
  if (!source) return { status: "error", code: "INVALID_ASSET", message: "El asset no existe en la Library de la marca o no está listo." };
  const assetType = TRANSLATABLE_TYPES.find((type) => type === source.assetType);
  if (!assetType) return { status: "error", code: "UNSUPPORTED", message: "Solo se traducen imágenes, videos, emails y blogs." };
  const base = { assetType, prompt: source.prompt ?? `Traducción al ${language}`, aspectRatio: source.aspectRatio ?? undefined, title: source.title ?? undefined, translation: { sourceAssetId: source.id, language } };
  if (assetType === "image") return startGeneration(ctx, gate, [{ ...base, operation: "asset_translation", prompt: imageTranslationPrompt(language) }], [source.id]);
  if (assetType !== "video") return startGeneration(ctx, gate, [{ ...base, operation: "asset_translation" }]);
  if (!source.durationMs) return { status: "error", code: "UNSUPPORTED", message: "El video no tiene duración registrada." };
  return startGeneration(ctx, gate, [{ ...base, operation: "video_translate", units: Math.ceil(source.durationMs / 1000) }]);
}

/**
 * Agrega subtítulos a un video listo de la marca y crea uno nuevo.
 * @param ctx Contexto del turno.
 * @param gate Llamada original, para la puerta de aprobación.
 * @param assetId Video de origen.
 * @param language Idioma hablado en el video.
 * @returns Resumen para el modelo o error si el origen no es un video listo.
 */
async function startCaptions(ctx: TurnContext, gate: SpendRequest, assetId: string, language: string) {
  const [source] = await ctx.deps.db
    .select()
    .from(creativeAssets)
    .where(and(eq(creativeAssets.id, assetId), eq(creativeAssets.brandId, ctx.brand.id), eq(creativeAssets.assetType, "video"), eq(creativeAssets.status, "ready"), isNull(creativeAssets.deletedAt)));
  if (!source) return { status: "error", code: "INVALID_VIDEO", message: "El video no existe en la Library de la marca o no está listo." };
  const title = source.title ? `${source.title} (subtítulos)`.slice(0, 120) : undefined;
  const spec: GenerationSpec = { assetType: "video", operation: "video_add_subtitles", prompt: source.prompt ?? "Subtítulos automáticos", aspectRatio: source.aspectRatio ?? undefined, title, captions: { sourceAssetId: source.id, language } };
  return startGeneration(ctx, gate, [spec]);
}

/** Duración mínima del tramo que conserva un recorte. */
const MIN_TRIM_SECONDS = 1;
/** Tope de los segundos aceptados en un recorte (validación del esquema). */
const MAX_TRIM_SECONDS = 3_600;

/**
 * Recorta un video listo de la marca (tramo entre dos segundos) y crea uno
 * nuevo; el original se conserva.
 * @param ctx Contexto del turno.
 * @param gate Llamada original, para la puerta de aprobación.
 * @param input Video de origen y tramo a conservar.
 * @returns Resumen para el modelo o error si el origen o el tramo no son válidos.
 */
async function startTrim(ctx: TurnContext, gate: SpendRequest, input: { assetId: string; startSeconds: number; endSeconds: number }) {
  const { assetId, startSeconds, endSeconds } = input;
  const [source] = await ctx.deps.db
    .select()
    .from(creativeAssets)
    .where(and(eq(creativeAssets.id, assetId), eq(creativeAssets.brandId, ctx.brand.id), eq(creativeAssets.assetType, "video"), eq(creativeAssets.status, "ready"), isNull(creativeAssets.deletedAt)));
  if (!source) return { status: "error", code: "INVALID_VIDEO", message: "El video no existe en la Library de la marca o no está listo." };
  if (endSeconds - startSeconds < MIN_TRIM_SECONDS) return { status: "error", code: "INVALID_RANGE", message: `El tramo a conservar debe durar al menos ${MIN_TRIM_SECONDS} s.` };
  if (source.durationMs && startSeconds >= source.durationMs / 1000) return { status: "error", code: "INVALID_RANGE", message: "El inicio queda fuera de la duración del video." };
  const end = source.durationMs ? Math.min(endSeconds, source.durationMs / 1000) : endSeconds;
  const title = source.title ? `${source.title} (recorte)`.slice(0, 120) : undefined;
  const spec: GenerationSpec = {
    assetType: "video",
    operation: "chat_edit",
    prompt: source.prompt ?? "Recorte de video",
    aspectRatio: source.aspectRatio ?? undefined,
    title,
    trim: { sourceAssetId: source.id, startSeconds, endSeconds: end },
  };
  return startGeneration(ctx, gate, [spec]);
}

/** Filtra referencias a imágenes listas de la misma marca. */
async function validReferences(ctx: TurnContext, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await ctx.deps.db
    .select({ id: creativeAssets.id })
    .from(creativeAssets)
    .where(and(inArray(creativeAssets.id, ids), eq(creativeAssets.brandId, ctx.brand.id), eq(creativeAssets.assetType, "image"), eq(creativeAssets.status, "ready"), isNull(creativeAssets.deletedAt)));
  return rows.map((r) => r.id);
}

const dnaUpdateSchema = z
  .object({
    toneOfVoice: z.string().max(1_000),
    slogan: z.string().max(300),
    mission: z.string().max(1_000),
    whatYouSell: z.string().max(1_000),
    idealCustomer: z.string().max(1_000),
    targetAudience: z.string().max(1_000),
    differentiator: z.string().max(1_000),
    useEmojis: z.boolean(),
    keywords: z.array(z.string().max(80)).max(30),
    keywordsToAvoid: z.array(z.string().max(80)).max(30),
  })
  .partial();

/**
 * Herramientas disponibles en un turno.
 * @param ctx Contexto del turno.
 */
/**
 * Ejecuta una operación de dominio y devuelve sus errores esperables como
 * resultado de la tool, para que el modelo pueda explicarlos o corregirlos.
 * @param run Operación.
 */
export async function domainResult<T>(run: () => Promise<T>): Promise<T | { status: "error"; code: string; message: string }> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AppError) return { status: "error", code: error.code, message: error.message };
    throw error;
  }
}

/** Vista de una tarea para el modelo. */
const taskView = (task: ScheduledTaskRow) => ({
  id: task.id,
  title: task.name,
  prompt: task.prompt,
  cronExpression: task.cronExpression,
  timezone: task.timezone,
  status: task.status,
  nextRunAt: task.nextRunAt?.toISOString() ?? null,
  lastRunAt: task.lastRunAt?.toISOString() ?? null,
  revision: task.revision,
});

/**
 * Tools de tareas programadas (crear, editar, pausar y revisar ejecuciones).
 * @param ctx Contexto del turno.
 */
function scheduledTaskTools(ctx: TurnContext): ToolSet {
  const { db } = ctx.deps;
  return {
    list_scheduled_tasks: tool({
      description: "Lista las tareas programadas activas y pausadas de la marca, con su horario, próxima ejecución y revisión.",
      inputSchema: z.object({}),
      execute: async () => (await listScheduledTasks(db, ctx.brand.id)).map(taskView),
    }),
    create_scheduled_task: tool({
      description:
        "Guarda una tarea recurrente que el agente ejecutará solo. Confirma antes con el usuario el horario. El cron tiene 5 campos y se evalúa en la zona de la marca; como máximo una vez por hora. El prompt debe ser autosuficiente. Si la tarea coincide con una plantilla, pasa su templateId: weekly-social (posts semanales de redes), weekly-blog (artículo SEO semanal), ads-performance, weekly-report, competitor-watch o trend-ideas.",
      inputSchema: createScheduledTaskSchema,
      execute: (input) =>
        domainResult(async () => ({
          status: "created",
          task: taskView(await createScheduledTask(db, ctx.brand, ctx.userId, input)),
        })),
    }),
    update_scheduled_task: tool({
      description: "Cambia los campos indicados de una tarea, o la pausa o reanuda. Usa la revisión de list_scheduled_tasks.",
      inputSchema: updateScheduledTaskSchema.extend({ scheduledTaskId: z.uuid() }),
      execute: ({ scheduledTaskId, ...input }) =>
        domainResult(async () => ({
          status: "updated",
          task: taskView(await updateScheduledTask(db, ctx.brand.id, scheduledTaskId, input)),
        })),
    }),
    list_scheduled_task_executions: tool({
      description: "Ejecuciones pasadas de las tareas de la marca, las más nuevas primero.",
      inputSchema: z.object({ scheduledTaskId: z.uuid().optional(), limit: z.number().int().min(1).max(100).default(20) }),
      execute: async ({ scheduledTaskId, limit }) =>
        (await listTaskRuns(db, ctx.brand.id, { taskId: scheduledTaskId, limit })).map((run) => ({
          id: run.id,
          task: run.taskName,
          status: run.status,
          startedAt: run.startedAt.toISOString(),
          finishedAt: run.finishedAt?.toISOString() ?? null,
          threadId: run.threadId,
          error: run.error,
        })),
    }),
  };
}

export function createTools(ctx: TurnContext): ToolSet {
  const { db } = ctx.deps;
  return {
    ask_user: tool({
      description: "Pregunta al usuario con opciones concretas cuando falta información imprescindible. El turno se detiene hasta que responda.",
      inputSchema: z.object({
        question: z.string().min(1).max(300),
        options: z.array(z.string().min(1).max(80)).min(1).max(6),
        multiple: z.boolean().default(false),
      }),
      execute: async ({ question, options, multiple }) => {
        const item = await appendItem(db, ctx.threadId, "structured_input", { question, options, multiple, allowSkip: true }, "in_progress");
        ctx.state.awaitingInput = true;
        ctx.added(item);
        return { status: "waiting_for_user" };
      },
    }),
    ask_user_for_assets: tool({
      description:
        "Pide al usuario que adjunte imágenes o videos (subidos o de la Library) cuando los necesitas para continuar. Muestra un botón para adjuntar y el turno se detiene; los adjuntos llegan en su próximo mensaje.",
      inputSchema: z.object({
        message: z.string().min(1).max(300),
        assetType: z.enum(["image", "video", "any"]).default("image"),
        max: z.number().int().min(1).max(MAX_ATTACHMENTS).default(1),
      }),
      execute: async ({ message, assetType, max }) => {
        const item = await appendItem(db, ctx.threadId, "widget", { widget: { kind: "assets.request", message, assetType, max } });
        ctx.added(item);
        return { status: "waiting_for_user" };
      },
    }),
    get_brand_dna: tool({
      description: "Devuelve el Brand DNA actual de la marca.",
      inputSchema: z.object({}),
      execute: async () => ({ brand: ctx.brand.name, dna: ctx.brand.dnaSummary || "(vacío)" }),
    }),
    save_brand_dna: tool({
      description: "Guarda datos del Brand DNA que el usuario confirmó explícitamente.",
      inputSchema: dnaUpdateSchema,
      execute: async (input) => {
        if (Object.keys(input).length === 0) return { status: "nothing_to_save" };
        await db.insert(brandDna).values({ brandId: ctx.brand.id, ...input }).onConflictDoUpdate({ target: brandDna.brandId, set: { ...input, updatedAt: new Date() } });
        return { status: "saved", fields: Object.keys(input) };
      },
    }),
    search_assets: tool({
      description: "Busca contenido ya creado de la marca (para reutilizarlo o usarlo como referencia).",
      inputSchema: z.object({ query: z.string().max(120).optional(), type: z.enum(["image", "carousel", "video", "email", "blog"]).optional() }),
      execute: async ({ query, type }) => {
        const filters = [eq(creativeAssets.brandId, ctx.brand.id), isNull(creativeAssets.deletedAt)];
        if (type) filters.push(eq(creativeAssets.assetType, type));
        if (query) filters.push(or(ilike(creativeAssets.title, `%${query}%`), ilike(creativeAssets.prompt, `%${query}%`))!);
        const rows = await db.select().from(creativeAssets).where(and(...filters)).orderBy(desc(creativeAssets.createdAt)).limit(SEARCH_LIMIT);
        return rows.map((r) => ({ id: r.id, type: r.assetType, status: r.status, title: r.title, prompt: r.prompt?.slice(0, PROMPT_PREVIEW_CHARS) }));
      },
    }),
    generate_image: tool({
      description: "Genera imágenes para la marca. Usa un prompt visual detallado y en inglés si mejora el resultado.",
      inputSchema: z.object({
        prompt: z.string().min(3).max(4_000),
        aspectRatio: z.enum(ASPECT_RATIOS).default("1:1"),
        count: z.number().int().min(1).max(MAX_IMAGES_PER_CALL).default(1),
        referenceAssetIds: z.array(z.uuid()).max(MAX_REFERENCES).default([]),
        ...approvalField,
      }),
      execute: async (input) => {
        const { prompt, aspectRatio, count, referenceAssetIds } = input;
        const references = await validReferences(ctx, referenceAssetIds);
        const specs = Array.from({ length: count }, () => ({ assetType: "image" as const, operation: "chat_image", prompt, aspectRatio }));
        const summary = count === 1 ? "Generar 1 imagen" : `Generar ${count} imágenes`;
        return startGeneration(ctx, spendRequest("generate_image", input, summary), specs, references);
      },
    }),
    generate_carousel: tool({
      description:
        "Crea un carrusel de 2 a 10 slides con un caption compartido. Cada slide reutiliza una imagen de la Library (`assetId`, sin costo) o genera una nueva (`prompt`, cobra como imagen).",
      inputSchema: z.object({
        caption: z.string().min(1).max(2_200),
        aspectRatio: z.enum(["1:1", "4:5"]).default("4:5"),
        slides: z
          .array(z.union([z.object({ assetId: z.uuid() }), z.object({ prompt: z.string().min(3).max(4_000) })]))
          .min(MIN_CAROUSEL_SLIDES)
          .max(MAX_CAROUSEL_SLIDES),
        ...approvalField,
      }),
      execute: (input) => startCarousel(ctx, spendRequest("generate_carousel", input, `Crear un carrusel de ${input.slides.length} slides`), input),
    }),
    generate_video: tool({
      description:
        "Genera un video corto para la marca. Sin imagen es texto a video (cobra por segundo); con `imageAssetId` anima esa imagen de la Library y, si además das `lastImageAssetId`, hace una transición fluida de la primera a la última. Describe acción, cámara y ambiente.",
      inputSchema: z.object({
        prompt: z.string().min(3).max(2_500),
        aspectRatio: z.enum(VIDEO_ASPECT_RATIOS).default("9:16"),
        durationSeconds: z.union([z.literal(5), z.literal(10)]).default(5),
        imageAssetId: z.uuid().optional(),
        lastImageAssetId: z.uuid().optional(),
        ...approvalField,
      }),
      execute: async (input) => {
        const { prompt, aspectRatio, durationSeconds, imageAssetId, lastImageAssetId } = input;
        if (lastImageAssetId && !imageAssetId) return { status: "error", code: "MISSING_FIRST_FRAME", message: "El frame final requiere también imageAssetId (frame inicial)." };
        const [image] = imageAssetId ? await validReferences(ctx, [imageAssetId]) : [];
        if (imageAssetId && !image) return { status: "error", code: "INVALID_IMAGE", message: "La imagen no existe en la Library de la marca o no está lista." };
        const [lastImage] = lastImageAssetId ? await validReferences(ctx, [lastImageAssetId]) : [];
        if (lastImageAssetId && !lastImage) return { status: "error", code: "INVALID_IMAGE", message: "La imagen final no existe en la Library de la marca o no está lista." };
        const spec: GenerationSpec = image
          ? { assetType: "video", operation: "video_image_to_video", prompt, aspectRatio, durationSeconds, imageAssetId: image, lastImageAssetId: lastImage ?? null }
          : { assetType: "video", operation: "video_broll", units: durationSeconds, prompt, aspectRatio, durationSeconds };
        return startGeneration(ctx, spendRequest("generate_video", input, `Generar un video de ${durationSeconds} segundos`), [spec]);
      },
    }),
    generate_ugc_video: tool({
      description:
        "Genera un video AI UGC: un actor del catálogo habla a cámara diciendo el guion, estilo selfie para Reels, TikTok o anuncios. Con `productAssetId` el actor sostiene ese producto. Guion breve y conversacional en el idioma de la marca. Cobra por segundo.",
      inputSchema: z.object({
        actorId: z.enum(UGC_ACTOR_IDS),
        script: z.string().min(3).max(UGC_SCRIPT_MAX_CHARS),
        aspectRatio: z.enum(UGC_ASPECT_RATIOS).default("9:16"),
        durationSeconds: z.union([z.literal(4), z.literal(6), z.literal(8)]).default(8),
        productAssetId: z.uuid().optional(),
        ...approvalField,
      }),
      execute: async (input) => {
        const { actorId, script, aspectRatio, durationSeconds, productAssetId } = input;
        const [product] = productAssetId ? await validReferences(ctx, [productAssetId]) : [];
        if (productAssetId && !product) return { status: "error", code: "INVALID_IMAGE", message: "La imagen del producto no existe en la Library de la marca o no está lista." };
        const operation = product ? "video_speaking_ai_ugc_holding_product" : "video_speaking_ai_ugc";
        const ugc = { actorId, script, productAssetId: product ?? null };
        const gate = spendRequest("generate_ugc_video", input, `Generar un video UGC de ${durationSeconds} segundos`);
        return startGeneration(ctx, gate, [{ assetType: "video", operation, units: durationSeconds, prompt: script, title: script.slice(0, 80), aspectRatio, durationSeconds, ugc }]);
      },
    }),
    generate_email: tool({
      description: "Redacta un email de marketing (asunto, preheader y HTML) a partir del pedido.",
      inputSchema: z.object({ request: z.string().min(3).max(4_000), ...approvalField }),
      execute: async (input) =>
        startGeneration(ctx, spendRequest("generate_email", input, "Redactar un email"), [{ assetType: "email", operation: "email_concept", prompt: input.request }]),
    }),
    generate_blog: tool({
      description: "Escribe un artículo de blog optimizado para SEO a partir del pedido.",
      inputSchema: z.object({ request: z.string().min(3).max(4_000), ...approvalField }),
      execute: async (input) =>
        startGeneration(ctx, spendRequest("generate_blog", input, "Escribir un artículo de blog"), [{ assetType: "blog", operation: "blog_article", prompt: input.request }]),
    }),
    revise_email: tool({
      description:
        "Revisa un email listo de la Library según las instrucciones del usuario y crea una versión nueva; el original se conserva. Aplica solo los cambios pedidos.",
      inputSchema: z.object({ assetId: z.uuid(), instructions: z.string().trim().min(3).max(REVISION_PROMPT_MAX_CHARS), ...approvalField }),
      execute: async (input) => startEmailRevision(ctx, spendRequest("revise_email", input, "Revisar un email"), input.assetId, input.instructions),
    }),
    add_captions: tool({
      description:
        "Agrega subtítulos automáticos a un video listo de la Library (transcribe el audio y los quema en el video) y crea un video nuevo; el original se conserva. `language` es el idioma hablado.",
      inputSchema: z.object({ assetId: z.uuid(), language: z.enum(TRANSLATION_LANGUAGE_CODES).default("es"), ...approvalField }),
      execute: async (input) => startCaptions(ctx, spendRequest("add_captions", input, "Agregar subtítulos a un video"), input.assetId, input.language),
    }),
    edit_video: tool({
      description:
        "Recorta un video listo de la Library conservando solo el tramo entre `startSeconds` y `endSeconds`, y crea un video nuevo; el original se conserva. Cuesta una edición de chat. Por ahora solo recorta: no une, acelera ni agrega efectos.",
      inputSchema: z.object({ assetId: z.uuid(), startSeconds: z.number().min(0).max(MAX_TRIM_SECONDS), endSeconds: z.number().positive().max(MAX_TRIM_SECONDS), ...approvalField }),
      execute: async (input) => startTrim(ctx, spendRequest("edit_video", input, "Recortar un video"), input),
    }),
    translate_asset: tool({
      description:
        "Traduce un asset listo de la marca a otro idioma y crea uno nuevo: imagen (regenera el texto visible), email, blog o video (doblaje con voz y lipsync, cobra por segundo del original).",
      inputSchema: z.object({ assetId: z.uuid(), language: z.enum(TRANSLATION_LANGUAGE_CODES), ...approvalField }),
      execute: async (input) => startTranslation(ctx, spendRequest("translate_asset", input, `Traducir un asset a ${input.language}`), input.assetId, input.language),
    }),
    create_social_post: tool({
      description:
        "Crea un post en el calendario social para que el usuario lo revise y apruebe. No publica nada. Usa assets listos de la marca (opcionales en Bluesky, X, LinkedIn, Facebook y Threads, donde basta el texto) y una fecha futura con zona horaria (ISO 8601 con offset).",
      inputSchema: createSocialPostSchema,
      execute: async (input) => {
        if (!isSchedulable(input.scheduledAt)) return { status: "invalid_date", message: "La fecha debe ser futura." };
        try {
          const post = await createSocialPost(db, ctx.brand.id, input, ctx.threadId);
          const account = await connectedAccount(db, ctx.brand.id, input.platform);
          return { status: "created", postId: post.id, reviewStatus: post.status, accountConnected: Boolean(account) };
        } catch (error) {
          if (error instanceof AppError) return { status: "error", message: error.message };
          throw error;
        }
      },
    }),
    list_social_posts: tool({
      description: "Lista los posts del calendario social en un rango de fechas (máximo 62 días).",
      inputSchema: calendarRangeSchema,
      execute: async ({ from, to }) => {
        const rows = await listPostsInRange(db, ctx.brand.id, new Date(from), new Date(to));
        return rows.map(({ post, account }) => ({
          id: post.id,
          platform: post.platform,
          status: post.status,
          scheduledAt: post.scheduledAt?.toISOString(),
          caption: post.caption.slice(0, PROMPT_PREVIEW_CHARS),
          account: account?.displayName ?? null,
        }));
      },
    }),
    create_seo_article: tool({
      description:
        "Agrega un blog listo de la Library al calendario SEO para que el usuario lo revise y apruebe. No publica nada. Usa una fecha futura con zona horaria (ISO 8601 con offset).",
      inputSchema: createSeoArticleSchema,
      execute: async (input) => {
        if (!isSchedulable(input.scheduledAt)) return { status: "invalid_date", message: "La fecha debe ser futura." };
        try {
          const article = await createSeoArticle(db, ctx.brand.id, input);
          const connection = await getSeoConnection(db, ctx.brand.id);
          return { status: "created", articleId: article.id, reviewStatus: article.status, blogConnected: Boolean(connection) };
        } catch (error) {
          if (error instanceof AppError) return { status: "error", message: error.message };
          throw error;
        }
      },
    }),
    list_seo_articles: tool({
      description: "Lista los artículos del calendario SEO en un rango de fechas (máximo 62 días).",
      inputSchema: calendarRangeSchema,
      execute: async ({ from, to }) => {
        const rows = await listArticlesInRange(db, ctx.brand.id, new Date(from), new Date(to));
        return rows.map(({ article, blog }) => ({
          id: article.id,
          status: article.status,
          scheduledAt: article.scheduledAt?.toISOString(),
          title: blog?.title ?? article.topic,
          liveUrl: article.liveUrl,
        }));
      },
    }),
    ...seoTools(ctx),
    ...scheduledTaskTools(ctx),
    ...adsTools(ctx),
    ...urlTools(ctx),
    ...memoryTools(ctx),
    ...integrationTools(ctx),
    ...helpTools(),
    connect_account: tool({
      description: "Muestra al usuario el botón para conectar una cuenta (red social, Meta Ads, WordPress o Shopify).",
      inputSchema: z.object({ platform: z.union([socialPlatformSchema, z.enum(CONNECT_NON_SOCIAL)]) }),
      execute: async ({ platform }) => {
        const item = await appendItem(db, ctx.threadId, "widget", { widget: { kind: "connect", platform } });
        ctx.added(item);
        return { status: "shown" };
      },
    }),
  };
}
