/**
 * Modelo de agente determinista para desarrollo local, e2e y evals sin costo.
 * Reconoce pedidos de imagen, email y blog y llama a la tool correspondiente;
 * tras un resultado de tool resume en texto. Si no reconoce el pedido, responde
 * con un eco.
 */
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";

type Prompt = Parameters<MockLanguageModelV4["doStream"]>[0]["prompt"];
type Chunk = Record<string, unknown> & { type: string };

const USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 10, text: 10, reasoning: undefined },
};
const CHUNK_DELAY_MS = 15;
const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
/** Idioma pedido en el texto, para `translate_asset`. */
const FAKE_LANGUAGE_WORDS: Record<string, RegExp> = { pt: /portugu/, fr: /franc[eé]s|french/, de: /alem[aá]n|german/, es: /español|spanish/, en: /ingl[eé]s|english/ };
const URL_PATTERN =/https?:\/\/[^\s"'<>]+/;
const ISO_DATE_PATTERN = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})/;
/** `Crea la tarea "Nombre" con cron "0 9 * * 1": prompt`. */
const TASK_PATTERN = /\b(?:tarea|task)\s+"([^"]+)"\s+(?:con\s+|with\s+)?cron\s+"([^"]+)"\s*:\s*(.+)$/is;
/** `Revisa el email <uuid>: instrucciones` (también en inglés y portugués). */
const EMAIL_REVISION_PATTERN = /\b(?:revisa|revise)\s+(?:el\s+|the\s+|o\s+)?e-?mail\s+\(?([0-9a-f-]{36})\)?\s*:\s*(.+)$/is;

/** Texto del último mensaje del usuario. */
function lastUserText(prompt: Prompt): string {
  const message = [...prompt].reverse().find((item) => item.role === "user");
  if (!message || typeof message.content === "string") return "";
  return message.content.map((part) => (part.type === "text" ? part.text : "")).join(" ");
}

/**
 * Decide qué tool pediría un modelo real para el texto dado.
 * @param text Pedido del usuario.
 * @returns Nombre e input de la tool, o `null` para responder con texto.
 */
export function fakeToolChoice(text: string): { toolName: string; input: Record<string, unknown> } | null {
  const lower = text.toLowerCase();
  const count = Math.min(Number(/\b(\d{1,2})\b/.exec(lower)?.[1] ?? 1), 4);
  const scheduledAt = ISO_DATE_PATTERN.exec(text)?.[0];
  const assetIds = lower.match(UUID_PATTERN) ?? [];
  const task = TASK_PATTERN.exec(text);
  if (task) return { toolName: "create_scheduled_task", input: { name: task[1], cronExpression: task[2], prompt: task[3]!.trim() } };
  const revision = EMAIL_REVISION_PATTERN.exec(text);
  if (revision) return { toolName: "revise_email", input: { assetId: revision[1]!.toLowerCase(), instructions: revision[2]!.trim() } };
  const disconnect = /\b(?:desconecta|disconnect)\s+(?:mi\s+|my\s+)?(instagram|facebook|tiktok|linkedin|youtube|threads|pinterest|meta_ads|wordpress|shopify|custom|webhook)\b/.exec(lower);
  if (disconnect) return { toolName: "disconnect_account", input: { platform: disconnect[1] } };
  const campaign = /\b(activa|pausa)\s+la\s+campaña\s+([0-9a-f-]{36})/.exec(lower);
  if (campaign) return { toolName: "update_ad_campaign_status", input: { campaignId: campaign[2], status: campaign[1] === "activa" ? "active" : "paused" } };
  const help = /^(?:ayuda|help)[:,]\s*(.+)/i.exec(text.trim());
  if (help) return { toolName: "search_documentation", input: { query: help[1]!.trim() } };
  if (/\b(integraciones|integrations|conexiones)\b/.test(lower)) return { toolName: "get_integrations", input: {} };
  if (/\b(analytics|métricas|metrics)\b/.test(lower)) return { toolName: "get_social_analytics", input: { limit: 20 } };
  const caption = /"([^"]+)"/.exec(text)?.[1];
  if (/\b(cambia|edita|change|edit)\b.*\bpost\b/.test(lower) && assetIds[0] && caption) {
    return { toolName: "update_social_post", input: { postId: assetIds[0], caption } };
  }
  const remember = /^(?:recuerda que|remember that)\s+(.+)/i.exec(text.trim());
  if (remember) {
    const scope = /\bnewsletter/.test(lower) ? "newsletter" : "general";
    return { toolName: "save_brand_memory", input: { memory: remember[1], scope } };
  }
  if (/(pídeme|ask me for)\b/.test(lower)) {
    const assetType = /\b(video|vídeo)/.test(lower) ? "video" : "image";
    return { toolName: "ask_user_for_assets", input: { message: "Adjunta lo que quieres que use como referencia.", assetType, max: 3 } };
  }
  if (/\b(anuncio|ad)\b/.test(lower) && assetIds.length > 0) {
    return { toolName: "create_ad_draft", input: { name: "Campaña de prueba", assetIds: assetIds.slice(0, 5) } };
  }
  if (/\b(campañas|campaigns)\b/.test(lower)) return { toolName: "list_ad_campaigns", input: { days: 7 } };
  const scheduling = /\b(programa|schedule)\b/.test(lower) && scheduledAt && assetIds.length > 0;
  if (scheduling && /\b(blog|artículo|article)/.test(lower)) {
    return { toolName: "create_seo_article", input: { blogAssetId: assetIds[0], scheduledAt } };
  }
  if (scheduling) {
    const platform = /\b(facebook|tiktok|linkedin|threads|pinterest|youtube)\b/.exec(lower)?.[1] ?? "instagram";
    return { toolName: "create_social_post", input: { platform, postType: "feed", caption: text.replace(UUID_PATTERN, "").trim(), scheduledAt, assetIds } };
  }
  if (/(subt[ií]tulos|captions)/.test(lower) && assetIds[0]) {
    const language = Object.entries(FAKE_LANGUAGE_WORDS).find(([, pattern]) => pattern.test(lower))?.[0] ?? "es";
    return { toolName: "add_captions", input: { assetId: assetIds[0], language } };
  }
  if (/\b(traduce|translate)/.test(lower) && assetIds[0]) {
    const language = Object.entries(FAKE_LANGUAGE_WORDS).find(([, pattern]) => pattern.test(lower))?.[0] ?? "en";
    return { toolName: "translate_asset", input: { assetId: assetIds[0], language } };
  }
  const url = URL_PATTERN.exec(text)?.[0];
  if (url && /\b(guarda|save)\b/.test(lower)) return { toolName: "save_image_from_url", input: { imageUrl: url } };
  if (url) return { toolName: "read_url", input: { url } };
  if (/\b(carrusel|carousel)/.test(lower)) {
    const slides = assetIds.length >= 2 ? assetIds.slice(0, 10).map((assetId) => ({ assetId })) : [1, 2, 3].map((n) => ({ prompt: `${text} (slide ${n})` }));
    return { toolName: "generate_carousel", input: { caption: text.replace(UUID_PATTERN, "").trim(), aspectRatio: "4:5", slides } };
  }
  if (/\bugc\b/.test(lower)) {
    const script = /"([^"]+)"/.exec(text)?.[1] ?? "Lo probé esta semana y ya no lo cambio por nada.";
    return { toolName: "generate_ugc_video", input: { actorId: "sofia", script, aspectRatio: "9:16", durationSeconds: 8, ...(assetIds[0] ? { productAssetId: assetIds[0] } : {}) } };
  }
  if (/\b(video|vídeo|reel)/.test(lower)) {
    const aspectRatio = /\b(1:1|9:16|16:9)\b/.exec(lower)?.[1] ?? "9:16";
    const durationSeconds = /\b10\s*(s|seg|segundos|seconds)\b/.test(lower) ? 10 : 5;
    const frames = { ...(assetIds[0] ? { imageAssetId: assetIds[0] } : {}), ...(assetIds[1] ? { lastImageAssetId: assetIds[1] } : {}) };
    return { toolName: "generate_video", input: { prompt: text, aspectRatio, durationSeconds, ...frames } };
  }
  if (/\b(imagen|imágenes|image|images|foto|photo)/.test(lower)) {
    const ratio = /\b(1:1|4:5|9:16|16:9)\b/.exec(lower)?.[1] ?? (/historia|story/.test(lower) ? "9:16" : "1:1");
    const referenceAssetIds = (lower.match(UUID_PATTERN) ?? []).slice(0, 4);
    return { toolName: "generate_image", input: { prompt: text, aspectRatio: ratio, count, referenceAssetIds } };
  }
  if (/\b(email|correo|newsletter)/.test(lower)) return { toolName: "generate_email", input: { request: text } };
  if (/\b(blog|artículo|article)/.test(lower)) return { toolName: "generate_blog", input: { request: text } };
  if (/\b(pregúntame|ask me)/.test(lower)) {
    return { toolName: "ask_user", input: { question: "¿Qué formato prefieres?", options: ["Post", "Historia", "Carrusel"], multiple: false } };
  }
  return null;
}

/** Fragmentos de texto en streaming. */
function textChunks(text: string): Chunk[] {
  const words = text.split(/(?<= )/);
  return [
    { type: "text-start", id: "t1" },
    ...words.map((delta) => ({ type: "text-delta", id: "t1", delta })),
    { type: "text-end", id: "t1" },
    { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage: USAGE },
  ];
}

/**
 * Tras «Apruebo (approvalId X)», repite la llamada que quedó pendiente con
 * esa aprobación, como haría un modelo real. La llamada sale de la nota
 * `[Aprobación <id> …. Llamada: <tool> <json>]` que deja el historial.
 * @param prompt Prompt del AI SDK.
 * @param text Último mensaje del usuario.
 */
function approvedRetry(prompt: Prompt, text: string): { toolName: string; input: Record<string, unknown> } | null {
  const approvalId = /approvalId ([0-9a-f-]{36})/.exec(text)?.[1];
  if (!approvalId) return null;
  const history = prompt.map((message) => (typeof message.content === "string" ? message.content : message.content.map((part) => (part.type === "text" ? part.text : "")).join(" "))).join("\n");
  const note = new RegExp(`\\[Aprobación ${approvalId} [^\\]]*?Llamada: (\\w+) (\\{.*\\})\\]`).exec(history);
  if (!note) return null;
  return { toolName: note[1]!, input: { ...(JSON.parse(note[2]!) as Record<string, unknown>), approvalId } };
}

/**
 * Respuesta del modelo falso para un prompt.
 * @param prompt Prompt del AI SDK.
 */
export function fakeAgentChunks(prompt: Prompt): Chunk[] {
  const last = prompt.at(-1);
  if (last?.role === "tool") return textChunks("Listo. Te dejé el resultado arriba; dime si quieres ajustar algo.");
  const text = lastUserText(prompt);
  if (/^no apruebo\b/i.test(text)) return textChunks("Entendido, no lo hago. Dime si quieres otra opción.");
  const choice = approvedRetry(prompt, text) ?? fakeToolChoice(text);
  if (!choice) return textChunks(`Entendido: ${text}`);
  return [
    { type: "tool-call", toolCallId: `call_${crypto.randomUUID()}`, toolName: choice.toolName, input: JSON.stringify(choice.input) },
    { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage: USAGE },
  ];
}

/** Crea el modelo falso. */
export function fakeAgentModel(): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    doStream: async ({ prompt }) => ({
      stream: simulateReadableStream({ chunks: fakeAgentChunks(prompt) as never[], chunkDelayInMs: CHUNK_DELAY_MS }),
    }),
  });
}
