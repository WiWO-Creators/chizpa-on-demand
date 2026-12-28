/**
 * API HTTP del agente. Todas las rutas `/v1` exigen el token corto de la app;
 * las que inician un turno responden con un stream SSE.
 */
import { generateContentIdeas, IDEA_KINDS } from "@chizpa/ai";
import { schema } from "@chizpa/db";
import {
  AppError,
  APPROVAL_DECIDE_ACTION,
  approvalDecisionSchema,
  type AgentTokenClaims,
  type Attachment,
  BULK_MAX_ASSETS,
  resumeSchema,
  structuredInputSchema,
  type StoredAttachment,
  type StructuredInputPayload,
  userMessageInputSchema,
  newThreadInputSchema,
  threadOrigin,
  type UserMessageInput,
  widgetActionSchema,
} from "@chizpa/shared";
import { appendItem, itemsAfter, setThreadStatus, toThreadSummary, updateItem, toThreadItem } from "@chizpa/threads";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { loadBrandContext } from "./agent/prompt";
import { decideApproval } from "./agent/approvals";
import { runTurn } from "./agent/run-turn";
import { hitMessageLimits, hitRateLimit, hitResumeLimit } from "./rate-limit";
import { assertBrandAccess, assertNotImpersonating, loadThread, verifyAgentToken } from "./auth";
import { registerAdsRoutes } from "./ads-routes";
import { registerCompetitorRoutes } from "./competitor-routes";
import { registerSeoRoutes } from "./seo-routes";
import { registerBrandRoutes } from "./brand-routes";
import type { AgentDeps } from "./deps";
import { registerHealthRoute } from "./health";
import { acquireThreadLock, type ThreadLock } from "./lock";
import { serveThreadStream } from "./stream";
import { guardReadOnlyRequest } from "./write-guard";

const { threads, threadItems, creativeAssets } = schema;
const TITLE_MAX_CHARS = 60;
const THREADS_PAGE_SIZE = 50;
const SKIPPED_ANSWER = "(omitido)";
const CONTINUE_MESSAGE = "Continúa";

declare module "fastify" {
  interface FastifyRequest {
    claims: AgentTokenClaims;
    /** Rol del usuario en el equipo, leído de la base en cada petición. */
    role: string;
  }
}

type Thread = typeof threads.$inferSelect;
const idParams = z.object({ id: z.uuid() });
const brandParams = z.object({ brandId: z.uuid() });
const afterSeqQuery = z.object({ afterSeq: z.coerce.number().int().min(0).default(0) });
const renameSchema = z.object({ title: z.string().trim().min(1).max(120) });
const ideasSchema = z.object({ kind: z.enum(IDEA_KINDS), seed: z.number().int().min(0).max(50).default(0) });
const IDEAS_PER_MINUTE = 10;
const exportSchema = z.object({ assetIds: z.array(z.uuid()).min(1).max(BULK_MAX_ASSETS) });
const EXPORTS_PER_MINUTE = 5;
const EXPORT_FILE_NAME = "chizpa-library.zip";

/**
 * Valida los adjuntos contra los assets listos y vigentes de la marca y les
 * agrega su tipo y título; descarta en silencio los ajenos o inexistentes.
 * @param deps Dependencias.
 * @param brandId Marca del hilo.
 * @param attachments Adjuntos pedidos por la UI.
 * @returns Adjuntos válidos en el orden recibido, sin duplicados.
 */
async function storedAttachments(deps: AgentDeps, brandId: string, attachments: Attachment[]): Promise<StoredAttachment[]> {
  const ids = [...new Set(attachments.map((attachment) => attachment.id))];
  if (ids.length === 0) return [];
  const rows = await deps.db
    .select({ id: creativeAssets.id, assetType: creativeAssets.assetType, title: creativeAssets.title })
    .from(creativeAssets)
    .where(and(inArray(creativeAssets.id, ids), eq(creativeAssets.brandId, brandId), eq(creativeAssets.status, "ready"), isNull(creativeAssets.deletedAt)));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [{ kind: "asset" as const, id, assetType: row.assetType, ...(row.title ? { title: row.title } : {}) }] : [];
  });
}

/** Título del hilo a partir del primer mensaje. */
function titleFrom(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > TITLE_MAX_CHARS ? `${clean.slice(0, TITLE_MAX_CHARS - 1)}…` : clean;
}

/**
 * Toma el lock del hilo o rechaza con 409.
 * @throws AppError CONFLICT si ya hay un turno en curso.
 */
async function lockOrConflict(deps: AgentDeps, threadId: string): Promise<ThreadLock> {
  const lock = await acquireThreadLock(deps.redis, threadId);
  if (!lock) throw new AppError("CONFLICT", "El agente ya está respondiendo en este hilo.");
  return lock;
}

/**
 * Lanza el turno en segundo plano; libera el lock al terminar pase lo que pase.
 * @param deps Dependencias.
 * @param thread Hilo.
 * @param userId Usuario que habló.
 * @param userItemId Mensaje que origina el turno.
 * @param lock Lock ya tomado.
 */
function launchTurn(deps: AgentDeps, thread: Thread, userId: string, userItemId: string, lock: ThreadLock): void {
  const controller = new AbortController();
  deps.runs.set(thread.id, controller);
  runTurn(deps, { threadId: thread.id, brandId: thread.brandId, userId, userItemId }, controller.signal)
    .catch(async (error) => {
      deps.log.error({ err: error, threadId: thread.id }, "el turno terminó con error");
      await setThreadStatus(deps.db, thread.id, "error").catch(() => undefined);
      deps.hub.emit(thread.id, { event: "done", data: { status: "error" } });
    })
    .finally(() => {
      deps.runs.delete(thread.id);
      void lock.release().catch(() => undefined);
    });
}

/**
 * Persiste el mensaje del usuario, lo emite y arranca el turno en un stream.
 * El lock debe estar tomado; si algo falla antes de lanzar, se libera.
 */
async function startTurnStream(
  deps: AgentDeps,
  request: FastifyRequest,
  reply: FastifyReply,
  thread: Thread,
  input: UserMessageInput,
  lock: ThreadLock,
  initial: Parameters<typeof serveThreadStream>[3]["initial"] = [],
): Promise<void> {
  let item;
  try {
    const attachments = await storedAttachments(deps, thread.brandId, input.attachments);
    item = await appendItem(deps.db, thread.id, "user_message", { text: input.text, quotedText: input.quotedText, attachments });
    if (!thread.title) await deps.db.update(threads).set({ title: titleFrom(input.text) }).where(eq(threads.id, thread.id));
  } catch (error) {
    await lock.release();
    throw error;
  }
  await serveThreadStream(deps, request, reply, {
    threadId: thread.id,
    teamId: thread.teamId,
    turn: true,
    initial: [...initial, { event: "thread.item.added", data: { item } }],
    start: () => launchTurn(deps, thread, request.claims.sub, item.id, lock),
  });
}

/** Texto que representa la respuesta a una pregunta del agente. */
function answerText(answers: { values: string[]; skipped: boolean }): string {
  return answers.skipped || answers.values.length === 0 ? SKIPPED_ANSWER : answers.values.join(", ");
}

/**
 * Registra las rutas.
 * @param app Instancia de Fastify.
 * @param deps Dependencias.
 * @param secret `AGENT_JWT_SECRET`.
 */
export function registerRoutes(app: FastifyInstance, deps: AgentDeps, secret: string): void {
  app.get("/health", async () => ({ ok: true, streams: deps.hub.size, runs: deps.runs.size }));
  registerHealthRoute(app, deps);

  app.register(async (v1) => {
    v1.decorateRequest("claims", null as unknown as AgentTokenClaims);
    v1.decorateRequest("role", "");
    v1.addHook("onRequest", async (request) => {
      if (request.method === "OPTIONS") return;
      request.claims = await verifyAgentToken(request.headers.authorization, secret);
      request.role = await assertBrandAccess(deps.db, request.claims);
      await guardReadOnlyRequest(deps.db, request.claims, request.method, request.url);
    });

    registerBrandRoutes(v1, deps);
    registerAdsRoutes(v1, deps);
    registerSeoRoutes(v1, deps);
    registerCompetitorRoutes(v1, deps);

    v1.get("/brands/:brandId/threads", async (request) => {
      const { brandId } = brandParams.parse(request.params);
      if (brandId !== request.claims.brandId) throw new AppError("FORBIDDEN", "El token es de otra marca.");
      const rows = await deps.db
        .select()
        .from(threads)
        .where(eq(threads.brandId, brandId))
        .orderBy(desc(sql`coalesce(${threads.lastItemAt}, ${threads.createdAt})`))
        .limit(THREADS_PAGE_SIZE);
      return { threads: rows.map(toThreadSummary) };
    });

    v1.post("/brands/:brandId/threads", async (request, reply) => {
      const { brandId } = brandParams.parse(request.params);
      if (brandId !== request.claims.brandId) throw new AppError("FORBIDDEN", "El token es de otra marca.");
      const input = newThreadInputSchema.parse(request.body);
      await hitMessageLimits(deps.redis, deps.messageLimits, request.claims);
      const [thread] = await deps.db
        .insert(threads)
        .values({
          brandId,
          teamId: request.claims.teamId,
          createdBy: request.claims.sub,
          title: titleFrom(input.text),
          origin: threadOrigin(input.firstChatPillar),
        })
        .returning();
      const lock = await lockOrConflict(deps, thread!.id);
      await startTurnStream(deps, request, reply, thread!, input, lock, [{ event: "thread.created", data: { thread: toThreadSummary(thread!) } }]);
    });

    v1.post("/brands/:brandId/ideas", async (request) => {
      const { brandId } = brandParams.parse(request.params);
      if (brandId !== request.claims.brandId) throw new AppError("FORBIDDEN", "El token es de otra marca.");
      const { kind, seed } = ideasSchema.parse(request.body);
      await hitRateLimit(deps.redis, `ideas:${request.claims.sub}`, IDEAS_PER_MINUTE, 60);
      const brand = await loadBrandContext(deps.db, brandId);
      const ideas = await generateContentIdeas(deps.ai, { name: brand.name, language: brand.language, summary: brand.dnaSummary }, kind, seed);
      return { ideas };
    });

    v1.post("/brands/:brandId/exports", async (request, reply) => {
      const { brandId } = brandParams.parse(request.params);
      if (brandId !== request.claims.brandId) throw new AppError("FORBIDDEN", "El token es de otra marca.");
      const { assetIds } = exportSchema.parse(request.body);
      await hitRateLimit(deps.redis, `exports:${request.claims.sub}`, EXPORTS_PER_MINUTE, 60);
      const exportId = crypto.randomUUID();
      await deps.queues.export.add("zip", { brandId, userId: request.claims.sub, assetIds }, { jobId: exportId });
      return reply.code(202).send({ exportId });
    });

    v1.get("/exports/:id", async (request) => {
      const { id } = idParams.parse(request.params);
      const job = await deps.queues.export.getJob(id);
      if (!job || job.data.brandId !== request.claims.brandId) throw new AppError("NOT_FOUND", "Export inexistente.");
      const state = await job.getState();
      if (state === "failed") return { exportId: id, status: "failed", downloadUrl: null, files: null };
      if (state !== "completed") return { exportId: id, status: "running", downloadUrl: null, files: null };
      const result = job.returnvalue as { key: string; files: number };
      const downloadUrl = await deps.storage.downloadUrl(result.key, EXPORT_FILE_NAME);
      return { exportId: id, status: "ready", downloadUrl, files: result.files };
    });

    v1.get("/threads/:id/items", async (request) => {
      const { id } = idParams.parse(request.params);
      const { afterSeq } = afterSeqQuery.parse(request.query);
      const thread = await loadThread(deps.db, request.claims, id);
      return { thread: toThreadSummary(thread), items: await itemsAfter(deps.db, id, afterSeq) };
    });

    v1.patch("/threads/:id", async (request) => {
      const { id } = idParams.parse(request.params);
      const { title } = renameSchema.parse(request.body);
      await loadThread(deps.db, request.claims, id);
      const [thread] = await deps.db.update(threads).set({ title }).where(eq(threads.id, id)).returning();
      return { thread: toThreadSummary(thread!) };
    });

    v1.delete("/threads/:id", async (request, reply) => {
      assertNotImpersonating(request.claims);
      const { id } = idParams.parse(request.params);
      await loadThread(deps.db, request.claims, id);
      deps.runs.get(id)?.abort();
      await deps.db.delete(threads).where(eq(threads.id, id));
      return reply.code(204).send();
    });

    v1.post("/threads/:id/messages", async (request, reply) => {
      const { id } = idParams.parse(request.params);
      const input = userMessageInputSchema.parse(request.body);
      const thread = await loadThread(deps.db, request.claims, id);
      await hitMessageLimits(deps.redis, deps.messageLimits, request.claims);
      const lock = await lockOrConflict(deps, id);
      await startTurnStream(deps, request, reply, thread, input, lock);
    });

    v1.post("/threads/:id/structured-input", async (request, reply) => {
      const { id } = idParams.parse(request.params);
      const { itemId, answers } = structuredInputSchema.parse(request.body);
      const thread = await loadThread(deps.db, request.claims, id);
      const [row] = await deps.db.select().from(threadItems).where(and(eq(threadItems.id, itemId), eq(threadItems.threadId, id)));
      if (!row || row.type !== "structured_input") throw new AppError("NOT_FOUND", "Pregunta inexistente.");
      if (row.status !== "in_progress") throw new AppError("CONFLICT", "La pregunta ya fue respondida.");
      await hitMessageLimits(deps.redis, deps.messageLimits, request.claims);
      const lock = await lockOrConflict(deps, id);
      const question = toThreadItem(row).payload as StructuredInputPayload;
      const answered = await updateItem(deps.db, itemId, { ...question, answers }, "done");
      const replaced = answered ? [{ event: "thread.item.replaced" as const, data: { item: answered } }] : [];
      // Las otras pestañas lo reciben por el hub; este stream aún no está suscrito.
      for (const event of replaced) deps.hub.emit(id, event);
      await startTurnStream(deps, request, reply, thread, { text: answerText(answers), attachments: [] }, lock, replaced);
    });

    v1.post("/threads/:id/actions", async (request, reply) => {
      const { id } = idParams.parse(request.params);
      const action = widgetActionSchema.parse(request.body);
      if (action.type !== "chizpa.continue_stopped_response" && action.type !== APPROVAL_DECIDE_ACTION) throw new AppError("VALIDATION", `Acción no soportada: ${action.type}`);
      const thread = await loadThread(deps.db, request.claims, id);
      if (action.type === "chizpa.continue_stopped_response") {
        await hitMessageLimits(deps.redis, deps.messageLimits, request.claims);
        const lock = await lockOrConflict(deps, id);
        return startTurnStream(deps, request, reply, thread, { text: CONTINUE_MESSAGE, attachments: [] }, lock);
      }
      assertNotImpersonating(request.claims);
      const { decision } = approvalDecisionSchema.parse(action.payload);
      await hitMessageLimits(deps.redis, deps.messageLimits, request.claims);
      const lock = await lockOrConflict(deps, id);
      const decided = await decideApproval(deps.db, id, action.itemId, decision, request.claims.sub, request.role).catch(async (error: unknown) => {
        await lock.release();
        throw error;
      });
      const replaced = decided.item ? [{ event: "thread.item.replaced" as const, data: { item: decided.item } }] : [];
      for (const event of replaced) deps.hub.emit(id, event);
      await startTurnStream(deps, request, reply, thread, { text: decided.text, attachments: [] }, lock, replaced);
    });

    v1.post("/threads/:id/resume", async (request, reply) => {
      const { id } = idParams.parse(request.params);
      const { afterSeq } = resumeSchema.parse(request.body);
      const thread = await loadThread(deps.db, request.claims, id);
      await hitResumeLimit(deps.redis, deps.messageLimits, request.claims);
      await serveThreadStream(deps, request, reply, { threadId: id, teamId: thread.teamId, afterSeq, turn: false });
    });

    v1.post("/threads/:id/stop", async (request) => {
      const { id } = idParams.parse(request.params);
      const thread = await loadThread(deps.db, request.claims, id);
      const run = deps.runs.get(id);
      if (run) run.abort();
      else if (thread.status === "running") await setThreadStatus(deps.db, id, "stopped");
      return { stopped: Boolean(run) };
    });
  }, { prefix: "/v1" });
}
