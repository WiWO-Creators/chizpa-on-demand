/**
 * Datos de catálogo iniciales: planes, precios, costos por operación y top-ups.
 * Origen: `tryholo-re/spec/pricing-raw.json` y `credit-costs.json`. Son valores
 * por defecto; producción los ajusta en la base sin desplegar código.
 * Los `stripe_price_id` se vinculan aparte (`npm run stripe:sync`).
 */
import type { Cadence } from "./schema/credits";

export interface PlanSeed {
  code: string;
  tier: number;
  name: string;
  monthlyCredits: number;
  dailyBonusCredits: number;
  maxBrands: number | null;
  maxMembers: number | null;
  maxParallelJobs: number;
  allowsExtraCredits: boolean;
  features: string[];
  prices: { cadence: Cadence; amountMinor: number }[];
}

/** El plan `trial` no se vende: aplica a equipos sin suscripción. */
export const planSeeds: PlanSeed[] = [
  {
    code: "trial",
    tier: 0,
    name: "Trial",
    monthlyCredits: 0,
    dailyBonusCredits: 0,
    maxBrands: 1,
    maxMembers: 1,
    maxParallelJobs: 1,
    allowsExtraCredits: false,
    features: [],
    prices: [],
  },
  {
    code: "starter",
    tier: 1,
    name: "Starter",
    monthlyCredits: 100,
    dailyBonusCredits: 3,
    maxBrands: 3,
    maxMembers: 3,
    maxParallelJobs: 2,
    allowsExtraCredits: false,
    features: ["socials", "seo", "ads", "library", "scheduled_tasks"],
    prices: [
      { cadence: "month", amountMinor: 3900 },
      { cadence: "quarter", amountMinor: 6900 },
    ],
  },
  {
    code: "scale",
    tier: 2,
    name: "Scale",
    monthlyCredits: 500,
    dailyBonusCredits: 5,
    maxBrands: 5,
    maxMembers: 5,
    maxParallelJobs: 6,
    allowsExtraCredits: true,
    features: ["socials", "seo", "ads", "library", "scheduled_tasks", "extra_credits"],
    prices: [
      { cadence: "month", amountMinor: 9900 },
      { cadence: "semester", amountMinor: 29000 },
      { cadence: "year", amountMinor: 34999 },
    ],
  },
  {
    code: "agency",
    tier: 3,
    name: "Agency",
    monthlyCredits: 2600,
    dailyBonusCredits: 5,
    maxBrands: null,
    maxMembers: null,
    maxParallelJobs: 10,
    allowsExtraCredits: true,
    features: ["socials", "seo", "ads", "library", "scheduled_tasks", "extra_credits", "priority_support"],
    prices: [
      { cadence: "month", amountMinor: 49900 },
      { cadence: "year", amountMinor: 479000 },
    ],
  },
];

export const creditCostSeeds: { operation: string; unit: "each" | "second"; cost: string; description: string }[] = [
  { operation: "image_concept", unit: "each", cost: "1", description: "Imagen desde concepto" },
  { operation: "image_content_swipe", unit: "each", cost: "1", description: "Imagen inspirada en referencia" },
  { operation: "image_template_clone", unit: "each", cost: "1", description: "Clon de plantilla" },
  { operation: "image_variations", unit: "each", cost: "1", description: "Variaciones de imagen" },
  { operation: "image_photoshoot", unit: "each", cost: "1", description: "Sesión de fotos IA" },
  { operation: "asset_clone", unit: "each", cost: "1", description: "Clon de un asset existente" },
  { operation: "social_media_concept", unit: "each", cost: "1", description: "Post social desde concepto" },
  { operation: "social_media_photoshoot", unit: "each", cost: "1", description: "Sesión de fotos para redes" },
  { operation: "social_media_content_swipe", unit: "each", cost: "1", description: "Post inspirado en referencia" },
  { operation: "social_media_variations", unit: "each", cost: "1", description: "Variaciones para redes" },
  { operation: "influencer_product", unit: "each", cost: "1", description: "Influencer con producto" },
  { operation: "email_concept", unit: "each", cost: "1", description: "Email desde concepto" },
  { operation: "email_template", unit: "each", cost: "1", description: "Email desde plantilla" },
  { operation: "blog_article", unit: "each", cost: "1", description: "Artículo de blog" },
  { operation: "chat_message", unit: "each", cost: "1", description: "Mensaje al agente" },
  { operation: "chat_edit", unit: "each", cost: "1", description: "Edición desde el chat" },
  { operation: "chat_image", unit: "each", cost: "1", description: "Imagen desde el chat" },
  { operation: "image_upscale", unit: "each", cost: "1", description: "Aumentar resolución" },
  { operation: "image_text_editor", unit: "each", cost: "0", description: "Editor de texto (gratis)" },
  { operation: "image_inpaint", unit: "each", cost: "1", description: "Editar zona de la imagen" },
  { operation: "video_add_subtitles", unit: "each", cost: "1", description: "Agregar subtítulos" },
  { operation: "asset_translation", unit: "each", cost: "1", description: "Traducir asset" },
  { operation: "video_clone", unit: "second", cost: "1.5", description: "Clon de video, por segundo" },
  { operation: "video_speaking_ai_ugc", unit: "second", cost: "1.5", description: "Video UGC con IA, por segundo" },
  {
    operation: "video_speaking_ai_ugc_holding_product",
    unit: "second",
    cost: "1.5",
    description: "UGC con producto en mano, por segundo",
  },
  { operation: "video_sora_ugc", unit: "second", cost: "1.5", description: "Video UGC generativo, por segundo" },
  { operation: "video_broll", unit: "second", cost: "1", description: "B-roll, por segundo" },
  { operation: "video_scripts", unit: "second", cost: "2.75", description: "Video con guion, por segundo" },
  { operation: "video_ai_lipsync", unit: "second", cost: "0.41", description: "Lip sync, por segundo (20 caracteres = 1 s)" },
  { operation: "video_ai_lipsync_v2v", unit: "second", cost: "0.41", description: "Lip sync V2V, por segundo" },
  { operation: "video_image_to_video", unit: "each", cost: "1", description: "Imagen a video" },
  { operation: "video_translate", unit: "second", cost: "1.67", description: "Traducción de video, por segundo" },
];

export const topupSeeds = [
  { credits: 110, amountMinor: 2500 },
  { credits: 240, amountMinor: 4900 },
  { credits: 540, amountMinor: 9900 },
];
