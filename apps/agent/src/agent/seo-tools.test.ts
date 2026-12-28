import { AppError } from "@chizpa/shared";
import type { ToolExecutionOptions } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

const publishing = vi.hoisted(() => ({
  approveArticle: vi.fn(),
  cancelArticle: vi.fn(),
  rescheduleArticle: vi.fn(),
  getSeoAutomations: vi.fn(),
  getSeoConnection: vi.fn(),
  getSeoPlan: vi.fn(),
  listArticlesInRange: vi.fn(),
  publicSeoConnection: vi.fn(),
}));
vi.mock("@chizpa/publishing", () => publishing);

import { seoTools } from "./seo-tools";
import type { TurnContext } from "./tools";

const options: ToolExecutionOptions<unknown> = { toolCallId: "call-1", messages: [], context: undefined };
const ARTICLE_ID = "6f1c2d3e-4b5a-4c7d-8e9f-0a1b2c3d4e5f";
const ctx = { deps: { db: {} }, brand: { id: "brand-1", language: "es", timezone: "America/Santiago" } } as unknown as TurnContext;

/** Ejecuta una tool SEO con el input dado. */
async function run(name: "get_seo_context" | "schedule_seo_article" | "cancel_seo_article", input: Record<string, unknown>): Promise<unknown> {
  return seoTools(ctx)[name]!.execute!(input, options);
}

describe("tools SEO del agente", () => {
  beforeEach(() => vi.resetAllMocks());

  it("get_seo_context resume blog, plan y próximos artículos sin secretos", async () => {
    publishing.getSeoConnection.mockResolvedValue({ provider: "wordpress" });
    publishing.publicSeoConnection.mockReturnValue({ provider: "wordpress", target: "https://blog.test", needsBlog: false, lastError: null, publishKey: "k" });
    publishing.getSeoAutomations.mockResolvedValue({ postsPerWeek: 2, autoIdeas: true, autoWrite: false, autoApprove: false });
    publishing.getSeoPlan.mockResolvedValue({ postsPerWeek: 2, topics: ["tema"] });
    publishing.listArticlesInRange.mockResolvedValue([
      { article: { id: ARTICLE_ID, status: "draft", scheduledAt: new Date("2030-01-02T10:00:00Z"), topic: "Idea" }, blog: null },
    ]);
    const result = (await run("get_seo_context", {})) as Record<string, unknown>;
    expect(result).toMatchObject({
      timezone: "America/Santiago",
      blog: { provider: "wordpress", target: "https://blog.test" },
      plannedTopics: ["tema"],
      upcoming: [{ id: ARTICLE_ID, status: "draft", title: "Idea", scheduledAt: "2030-01-02T10:00:00.000Z" }],
    });
    expect(JSON.stringify(result)).not.toContain("publishKey");
  });

  it("get_seo_context sin blog conectado devuelve blog nulo", async () => {
    publishing.getSeoConnection.mockResolvedValue(null);
    publishing.getSeoAutomations.mockResolvedValue(null);
    publishing.getSeoPlan.mockResolvedValue(null);
    publishing.listArticlesInRange.mockResolvedValue([]);
    expect(await run("get_seo_context", {})).toMatchObject({ blog: null, automations: null, plannedTopics: [], upcoming: [] });
  });

  it("schedule_seo_article cambia la fecha y aprueba", async () => {
    const scheduledAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    publishing.approveArticle.mockResolvedValue({ article: { id: ARTICLE_ID, scheduledAt: new Date(scheduledAt) } });
    expect(await run("schedule_seo_article", { articleId: ARTICLE_ID, scheduledAt })).toEqual({ status: "scheduled", articleId: ARTICLE_ID, scheduledAt });
    expect(publishing.rescheduleArticle).toHaveBeenCalledWith(ctx.deps.db, "brand-1", ARTICLE_ID, scheduledAt);
  });

  it("schedule_seo_article rechaza fechas pasadas sin tocar nada", async () => {
    const result = await run("schedule_seo_article", { articleId: ARTICLE_ID, scheduledAt: "2020-01-01T00:00:00Z" });
    expect(result).toMatchObject({ status: "invalid_date" });
    expect(publishing.approveArticle).not.toHaveBeenCalled();
  });

  it("schedule_seo_article devuelve el error de dominio al modelo", async () => {
    publishing.approveArticle.mockRejectedValue(new AppError("ACCOUNT_REQUIRED", "Conecta tu blog antes de programar."));
    expect(await run("schedule_seo_article", { articleId: ARTICLE_ID })).toMatchObject({ status: "error", code: "ACCOUNT_REQUIRED" });
  });

  it("cancel_seo_article devuelve a borrador o explica el conflicto", async () => {
    publishing.cancelArticle.mockResolvedValueOnce({ article: { id: ARTICLE_ID, status: "draft" } });
    expect(await run("cancel_seo_article", { articleId: ARTICLE_ID })).toEqual({ status: "canceled", articleId: ARTICLE_ID, reviewStatus: "draft" });
    publishing.cancelArticle.mockRejectedValueOnce(new AppError("CONFLICT", "El artículo ya no está programado."));
    expect(await run("cancel_seo_article", { articleId: ARTICLE_ID })).toMatchObject({ status: "error", code: "CONFLICT" });
  });
});
