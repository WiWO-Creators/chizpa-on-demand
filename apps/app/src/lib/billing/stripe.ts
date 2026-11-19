import "server-only";
import Stripe from "stripe";
import { AppError } from "@chizpa/shared";
import { env } from "../env";

/** Marca de los objetos creados por la plataforma (el sitio usa `site`). */
export const STRIPE_APP = "platform";
const STRIPE_TIMEOUT_MS = 20_000;

let client: Stripe | undefined;

/**
 * Cliente de Stripe compartido.
 * @throws AppError PROVIDER_FAILED si falta `STRIPE_SECRET_KEY`.
 */
export function stripe(): Stripe {
  const key = env().STRIPE_SECRET_KEY;
  if (!key) throw new AppError("PROVIDER_FAILED", "Stripe no está configurado.");
  client ??= new Stripe(key, { maxNetworkRetries: 2, timeout: STRIPE_TIMEOUT_MS, appInfo: { name: "chizpa-platform" } });
  return client;
}
