import "server-only";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { schema } from "@chizpa/db";
import { AppError } from "@chizpa/shared";
import { db } from "./db";

const { surveyResponses, threads } = schema;

/** Encuestas in-app conocidas. */
export const SURVEYS = ["getting_started"] as const;
export type Survey = (typeof SURVEYS)[number];
/** Largo máximo del comentario libre. */
const COMMENT_MAX = 1_000;

export const surveyAnswerSchema = z
  .object({
    score: z.number().int().min(1).max(5).optional(),
    comment: z.string().trim().max(COMMENT_MAX).optional(),
    dismissed: z.literal(true).optional(),
  })
  .refine((value) => value.score !== undefined || value.dismissed, { message: "Falta la nota o el descarte." });
export type SurveyAnswer = z.infer<typeof surveyAnswerSchema>;

/**
 * Valida el nombre de la encuesta recibido en la URL.
 * @param value Segmento de la ruta.
 * @throws AppError NOT_FOUND si no existe.
 */
export function parseSurvey(value: string): Survey {
  const survey = SURVEYS.find((known) => known === value.replace(/-/g, "_"));
  if (!survey) throw new AppError("NOT_FOUND", "Encuesta desconocida.");
  return survey;
}

/**
 * Si corresponde mostrar la encuesta: el usuario ya conversó con el agente al
 * menos una vez y todavía no la respondió ni la descartó.
 * @param userId Usuario.
 * @param survey Encuesta.
 */
export async function isSurveyPending(userId: string, survey: Survey): Promise<boolean> {
  const [answered, engaged] = await Promise.all([
    db
      .select({ id: surveyResponses.id })
      .from(surveyResponses)
      .where(and(eq(surveyResponses.userId, userId), eq(surveyResponses.survey, survey)))
      .limit(1),
    db.select({ id: threads.id }).from(threads).where(eq(threads.createdBy, userId)).limit(1),
  ]);
  return engaged.length > 0 && answered.length === 0;
}

/**
 * Guarda la nota, el comentario o el descarte. Responder de nuevo actualiza la
 * misma fila (por ejemplo, la nota primero y el comentario después).
 * @param userId Usuario.
 * @param survey Encuesta.
 * @param answer Respuesta validada.
 */
export async function answerSurvey(userId: string, survey: Survey, answer: SurveyAnswer): Promise<void> {
  const changes = {
    ...(answer.score !== undefined && { score: answer.score }),
    ...(answer.comment && { comment: answer.comment }),
    ...(answer.dismissed && { dismissed: 1 }),
  };
  await db
    .insert(surveyResponses)
    .values({ userId, survey, ...changes })
    .onConflictDoUpdate({
      target: [surveyResponses.userId, surveyResponses.survey],
      set: { ...changes, updatedAt: new Date() },
    });
}
