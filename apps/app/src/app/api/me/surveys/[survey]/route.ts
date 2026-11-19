import { authed, parseBody } from "@/lib/api";
import { answerSurvey, isSurveyPending, parseSurvey, surveyAnswerSchema } from "@/lib/surveys";

/** Si la encuesta está pendiente para el usuario. */
export const GET = authed<{ survey: string }>(async ({ params, session }) => ({
  pending: await isSurveyPending(session.user.id, parseSurvey(params.survey)),
}));

/** Guarda la nota, el comentario o el descarte de la encuesta. */
export const PUT = authed<{ survey: string }>(async ({ req, params, session }) => {
  const survey = parseSurvey(params.survey);
  await answerSurvey(session.user.id, survey, await parseBody(req, surveyAnswerSchema));
  return { ok: true };
});
