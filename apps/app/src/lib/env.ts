import "server-only";
import { z } from "zod";

const optional = z
  .string()
  .optional()
  .transform((value) => (value ? value : undefined));

const schema = z.object({
  DATABASE_URL: z.string().url(),
  BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET debe tener al menos 32 caracteres"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  /** Exige email verificado para entrar con contraseña. Solo las pruebas e2e lo apagan. */
  REQUIRE_EMAIL_VERIFICATION: z.enum(["true", "false"]).default("true"),
  RESEND_API_KEY: optional,
  /** Envío por SMTP propio (p. ej. `smtp://127.0.0.1:25` o `smtps://usuario:clave@host:465`); tiene prioridad sobre Resend. */
  SMTP_URL: optional,
  EMAIL_FROM: z.string().default("Chizpa <hola@chizpa.com>"),
  STRIPE_SECRET_KEY: optional,
  STRIPE_WEBHOOK_SECRET: optional,
  /** Top-up con monto libre; vacío = valores de `billingPolicy.customTopup`. */
  BILLING_TOPUP_MIN_USD: optional,
  BILLING_TOPUP_MAX_USD: optional,
  BILLING_TOPUP_STEP_USD: optional,
  BILLING_TOPUP_CREDITS_PER_USD: optional,
  /** Días máximos de una pausa de suscripción; vacío = 90. */
  BILLING_MAX_PAUSE_DAYS: optional,
  AGENT_URL: z.string().url().default("http://localhost:4000"),
  AGENT_JWT_SECRET: optional,
  S3_ENDPOINT: optional,
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: z.string().default("chizpa"),
  S3_ACCESS_KEY_ID: optional,
  S3_SECRET_ACCESS_KEY: optional,
  S3_PUBLIC_URL: optional,
  CREDENTIALS_ENCRYPTION_KEY: optional,
  /** `fake` en desarrollo: nunca contacta redes reales. */
  SOCIAL_PROVIDER: z.enum(["fake", "zernio"]).default("fake"),
  /** `fake` en desarrollo: nunca crea campañas reales. */
  ADS_PROVIDER: z.enum(["fake", "zernio"]).default("fake"),
  ZERNIO_API_KEY: optional,
  ZERNIO_BASE_URL: optional,
  ZERNIO_WEBHOOK_SECRET: optional,
  /** Antigüedad máxima (s) del `timestamp` de un webhook de Zernio; cubre sus reintentos. */
  ZERNIO_WEBHOOK_TOLERANCE_SECONDS: z.string().regex(/^[1-9]\d*$/, "Debe ser un entero positivo").default("86400"),
  /** Secreto(s) `whsec_...` del webhook de WiwoLab, separados por comas (rotación). La clave de API de Lab vive solo en el worker. */
  LAB_WEBHOOK_SECRET: optional,
  /** Ventana (s) entre la marca firmada de un webhook de Lab y la hora actual; Lab recomienda 5 min. */
  LAB_WEBHOOK_TOLERANCE_SECONDS: z.string().regex(/^[1-9]\d*$/, "Debe ser un entero positivo").default("300"),
  /** `fake` en desarrollo: el OAuth de WordPress.com y Shopify no sale de la app. */
  SITE_OAUTH_PROVIDER: z.enum(["fake", "real"]).default("fake"),
  WPCOM_CLIENT_ID: optional,
  WPCOM_CLIENT_SECRET: optional,
  SHOPIFY_CLIENT_ID: optional,
  SHOPIFY_CLIENT_SECRET: optional,
  SHOPIFY_SCOPES: optional,
  /** Observabilidad propia: ver `docs/plataforma/17-observabilidad.md`. */
  OBSERVABILITY_ENABLED: z.enum(["true", "false"]).default("true"),
  OBSERVABILITY_ALERT_WEBHOOK_URL: z.union([z.string().url(), z.literal("")]).optional(),
  OBSERVABILITY_CLIENT_RATE_PER_MINUTE: z.string().regex(/^[1-9]\d*$/, "Debe ser un entero positivo").default("10"),
  /** Cabecera con la IP real del cliente que fija la plataforma; vacío = `x-vercel-forwarded-for`, `x-real-ip` o el último salto de `x-forwarded-for`. */
  OBSERVABILITY_CLIENT_IP_HEADER: optional,
  /** Proxies de confianza delante de la app al leer `x-forwarded-for` desde la derecha. */
  OBSERVABILITY_CLIENT_TRUSTED_HOPS: z.string().regex(/^[1-9]\d*$/, "Debe ser un entero positivo").default("1"),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

/**
 * Lee y valida las variables de entorno del servidor una sola vez.
 * @returns Variables tipadas.
 * @throws Error con la lista de variables inválidas.
 */
export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    throw new Error(`Variables de entorno inválidas:\n${issues.join("\n")}`);
  }
  cached = parsed.data;
  return cached;
}
