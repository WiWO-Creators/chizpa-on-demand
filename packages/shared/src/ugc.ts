/**
 * AI UGC: catálogo de actores y límites compartidos entre el agente, el worker
 * y el asistente de la app. La descripción va al prompt del modelo de video;
 * los nombres visibles viven en los mensajes de la app.
 */

export const UGC_ACTORS = [
  { id: "sofia", gender: "female", description: "a friendly Latina woman in her late twenties with long dark wavy hair, casual beige sweater, warm smile" },
  { id: "valentina", gender: "female", description: "an energetic woman in her early twenties with a blonde ponytail, white t-shirt, expressive and upbeat" },
  { id: "carmen", gender: "female", description: "a confident woman in her forties with short grey hair and glasses, linen shirt, calm and trustworthy" },
  { id: "mateo", gender: "male", description: "a relaxed man in his late twenties with a short beard and curly hair, denim jacket, natural and charismatic" },
  { id: "diego", gender: "male", description: "a fit man in his thirties with a buzz cut, black hoodie, enthusiastic and direct" },
  { id: "andres", gender: "male", description: "a friendly man in his fifties with salt-and-pepper hair, polo shirt, warm and reassuring" },
] as const;
export type UgcActor = (typeof UGC_ACTORS)[number];
export type UgcActorId = UgcActor["id"];
export const UGC_ACTOR_IDS = UGC_ACTORS.map((actor) => actor.id) as [UgcActorId, ...UgcActorId[]];

export const UGC_ASPECT_RATIOS = ["9:16", "16:9"] as const;
export type UgcAspectRatio = (typeof UGC_ASPECT_RATIOS)[number];
export const UGC_DURATIONS = [4, 6, 8] as const;
export type UgcDuration = (typeof UGC_DURATIONS)[number];
/** Guion breve: el actor habla en tiempo real y los textos largos se cortan. */
export const UGC_SCRIPT_MAX_CHARS = 300;

/**
 * Busca un actor por id.
 * @param id Id recibido.
 * @returns El actor o `undefined`.
 */
export function ugcActor(id: string): UgcActor | undefined {
  return UGC_ACTORS.find((actor) => actor.id === id);
}
