/** Validación y preparación de eventos de producto. */
import { jsonBytes, redact } from "./redact";

/** Eventos clave del producto; nombres nuevos deben respetar `EVENT_NAME`. */
export const PRODUCT_EVENTS = {
  signup: "signup",
  brandCreated: "brand_created",
  onboardingCompleted: "onboarding_completed",
  checkoutStarted: "checkout_started",
  subscriptionActivated: "subscription_activated",
  firstContentGenerated: "first_content_generated",
} as const;

/** snake_case en minúsculas, con puntos opcionales para agrupar (`billing.checkout_started`). */
export const EVENT_NAME = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/;
export const EVENT_NAME_MAX = 64;

export interface TrackContext {
  userId?: string | null;
  teamId?: string | null;
  brandId?: string | null;
}

export interface PreparedEvent {
  name: string;
  props: Record<string, unknown>;
  userId: string | null;
  teamId: string | null;
  brandId: string | null;
}

/**
 * Indica si un nombre de evento es válido.
 * @param name Nombre candidato.
 */
export function isValidEventName(name: unknown): name is string {
  return typeof name === "string" && name.length <= EVENT_NAME_MAX && EVENT_NAME.test(name);
}

/**
 * Valida el nombre y deja las props sin PII sensible y dentro del tamaño máximo.
 * Los correos y claves tipo token/password se redactan siempre en las props.
 * @param name Nombre del evento.
 * @param props Propiedades libres.
 * @param context Usuario, equipo y marca asociados.
 * @param maxPropsBytes Tope de bytes del JSON de props.
 * @returns El evento listo para insertar, o null si el nombre es inválido.
 */
export function prepareEvent(name: string, props: Record<string, unknown> | undefined, context: TrackContext, maxPropsBytes: number): PreparedEvent | null {
  if (!isValidEventName(name)) return null;
  let clean = (redact(props ?? {}, { redactEmail: true, maxDepth: 3, maxString: 200 }) as Record<string, unknown> | null) ?? {};
  if (typeof clean !== "object" || Array.isArray(clean)) clean = {};
  if (jsonBytes(clean) > maxPropsBytes) clean = { _truncated: true };
  return { name, props: clean, userId: context.userId ?? null, teamId: context.teamId ?? null, brandId: context.brandId ?? null };
}
