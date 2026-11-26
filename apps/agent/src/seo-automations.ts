/**
 * Pasada de las automatizaciones SEO: cada lunes (hora de la marca) propone
 * las ideas de la semana siguiente y, con la redacción automática, escribe las
 * ideas que se publican en los próximos siete días.
 */
import { generateSeoIdeas } from "@chizpa/ai";
import { claimWeeklyIdeaRuns, dueAutoWrites, freeWeeklySlots, getSeoPlan, savePlanIdeas, type WeeklyIdeaRun } from "@chizpa/publishing";
import { SEO_ARTICLE_FORMATS } from "@chizpa/shared";
import { loadBrandContext } from "./agent/prompt";
import type { AgentDeps } from "./deps";
import { enqueueArticleWriting } from "./seo-routes";
import { writableTeamChecker } from "./write-guard";

/** Cada 5 minutos: la redacción arranca poco después de activarla. */
export const SEO_AUTOMATIONS_PATTERN = "*/5 * * * *";
/** Redacciones por pasada; el resto queda para la siguiente. */
const WRITE_BATCH = 10;
/** Cuántas veces el lote se pide a la DB para descartar equipos en solo lectura. */
const READ_ONLY_OVERFETCH = 5;

/** Resultado de una pasada. */
export interface SeoAutomationsResult {
  ideas: number;
  writing: number;
}

/**
 * Propone y guarda las ideas de la semana siguiente de una marca.
 * @returns Ideas creadas.
 */
async function proposeWeeklyIdeas(deps: AgentDeps, run: WeeklyIdeaRun, now: Date, canWrite: (teamId: string) => Promise<boolean>): Promise<number> {
  const slots = await freeWeeklySlots(deps.db, run, now);
  if (slots.length === 0) return 0;
  const brand = await loadBrandContext(deps.db, run.brandId);
  if (!(await canWrite(brand.teamId))) return 0;
  const previous = await getSeoPlan(deps.db, run.brandId);
  const ideas = await generateSeoIdeas(deps.ai, { name: brand.name, language: brand.language, summary: brand.dnaSummary }, slots.length, SEO_ARTICLE_FORMATS, previous?.topics ?? []);
  return (await savePlanIdeas(deps.db, run.brandId, run.postsPerWeek, ideas, slots)).length;
}

/**
 * Una pasada. Cada marca e idea falla por separado: un error se registra y
 * no frena al resto.
 * @param deps Dependencias.
 * @param now Instante de la pasada.
 * @returns Ideas creadas y redacciones encoladas.
 */
export async function runSeoAutomations(deps: AgentDeps, now: Date): Promise<SeoAutomationsResult> {
  const result: SeoAutomationsResult = { ideas: 0, writing: 0 };
  const canWrite = writableTeamChecker(deps.db);
  let attempted = 0;
  for (const run of await claimWeeklyIdeaRuns(deps.db, now)) {
    try {
      result.ideas += await proposeWeeklyIdeas(deps, run, now, canWrite);
    } catch (error) {
      deps.log.error({ err: error, brandId: run.brandId }, "fallaron las ideas automáticas");
    }
  }
  // Se piden más candidatas de las que se escriben: las de equipos en solo lectura se saltan y no deben acaparar el lote.
  for (const candidate of await dueAutoWrites(deps.db, now, WRITE_BATCH * READ_ONLY_OVERFETCH)) {
    if (attempted >= WRITE_BATCH) break;
    if (!(await canWrite(candidate.teamId))) continue;
    attempted += 1;
    try {
      await enqueueArticleWriting(deps, candidate);
      result.writing += 1;
    } catch (error) {
      deps.log.warn({ err: error, articleId: candidate.articleId }, "no se pudo empezar la redacción automática");
    }
  }
  return result;
}
