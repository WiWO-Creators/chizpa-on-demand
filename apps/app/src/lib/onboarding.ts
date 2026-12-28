/**
 * Reglas del onboarding de marca compartidas por servidor y cliente: avance
 * de la barra, orden de pasos y score de la revisión por secciones.
 */
import {
  DNA_SCORE_WEIGHTS,
  DNA_SECTIONS,
  type DnaSection,
  type DnaSignal,
  type OnboardingStep,
} from "@chizpa/shared";

/** Cada cuánto se consulta el estado del research mientras corre. */
export const RESEARCH_POLL_MS = 2_000;

/** Avance de la barra superior por paso (0–1). */
export const ONBOARDING_PROGRESS: Record<OnboardingStep, number> = {
  "website-url": 0.25,
  "manual-brand-profile": 0.25,
  "select-pillars": 0.5,
  analyzing: 0.6,
  "brand-dna-review": 0.75,
  "invite-team": 0.95,
};

/** Secciones que se confirman en la revisión, en orden (estrategia queda para el workspace). */
export const REVIEW_SECTIONS = [
  "identity",
  "visual",
  "voice",
  "products",
] as const satisfies readonly DnaSection[];
export type ReviewSection = (typeof REVIEW_SECTIONS)[number];

/** Vista del workspace a la que se llega al terminar el onboarding. */
export const ONBOARDING_EXIT_VIEW = "library";

/** Marca aún no creada (segmento de los pasos previos a crearla). */
export const NEW_BRAND = "new";

/**
 * Ruta de un paso del onboarding.
 * @param brandId Marca o `new`.
 * @param step Paso.
 */
export const stepHref = (brandId: string, step: OnboardingStep) =>
  `/onboarding/${brandId}/${step}`;

/**
 * Puntos que aporta una sección según las señales completas.
 * @param signals Señales del Brand DNA.
 * @param section Sección.
 */
export function sectionPoints(
  signals: Record<DnaSignal, boolean>,
  section: DnaSection,
): number {
  return (DNA_SECTIONS[section] as readonly DnaSignal[]).reduce(
    (sum, key) => (signals[key] ? sum + DNA_SCORE_WEIGHTS[key] : sum),
    0,
  );
}

/**
 * Score visible durante la revisión: solo suman las secciones ya confirmadas.
 * @param signals Señales del Brand DNA.
 * @param confirmed Cantidad de secciones confirmadas (en orden).
 */
export function reviewScore(
  signals: Record<DnaSignal, boolean>,
  confirmed: number,
): number {
  return REVIEW_SECTIONS.slice(0, confirmed).reduce(
    (sum, section) => sum + sectionPoints(signals, section),
    0,
  );
}

/**
 * Destino del botón «atrás» de cada paso.
 * @param step Paso actual.
 * @param hasWebsite Si la marca tiene web (decide entre URL y perfil manual).
 * @returns Paso anterior o `null` para volver al selector de marcas.
 */
export function previousStep(
  step: OnboardingStep,
  hasWebsite: boolean,
): OnboardingStep | null {
  if (step === "website-url") return null;
  if (step === "manual-brand-profile") return "website-url";
  if (step === "select-pillars")
    return hasWebsite ? "website-url" : "manual-brand-profile";
  if (step === "invite-team") return "brand-dna-review";
  return "select-pillars";
}

/** Mensaje a mostrar según el código de error del research. */
export type ResearchErrorKey = "robots" | "unreachable" | "timeout" | "generic";

/**
 * Agrupa los códigos de error del research en mensajes para el usuario.
 * @param code Código guardado por el worker (`robots`, `timeout`, …).
 */
export function researchErrorKey(code: string | null): ResearchErrorKey {
  if (code === "robots" || code === "timeout") return code;
  if (code === "blocked" || code === "status" || code === "network")
    return "unreachable";
  return "generic";
}

/**
 * Paso siguiente a los pilares: espera al research si sigue corriendo.
 * @param researchStatus Estado del research de la marca.
 */
export function stepAfterPillars(researchStatus: string): OnboardingStep {
  return researchStatus === "running" ? "analyzing" : "brand-dna-review";
}
