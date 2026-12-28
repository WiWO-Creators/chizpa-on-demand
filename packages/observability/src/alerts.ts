/** Aviso por webhook cuando aparece un error nuevo o reaparece uno resuelto. */
import type { ErrorApp } from "@chizpa/db/schema";

export type AlertKind = "new" | "reopened";

export interface ErrorAlert {
  kind: AlertKind;
  app: ErrorApp;
  fingerprint: string;
  name: string;
  message: string;
  release: string | undefined;
  environment: string;
  count: number;
  url: string | undefined;
}

export interface AlertOptions {
  webhookUrl: string | undefined;
  timeoutMs: number;
  fetch?: typeof fetch;
}

/**
 * Arma el cuerpo JSON del webhook. Incluye `text` para que Slack/Discord/Mattermost
 * lo muestren sin configuración; nunca incluye contexto ni stack.
 * @param alert Datos del error.
 */
export function buildAlertPayload(alert: ErrorAlert): Record<string, unknown> {
  const label = alert.kind === "new" ? "Error nuevo" : "Error reabierto";
  const link = alert.url ? ` ${alert.url}` : "";
  return {
    ...alert,
    text: `[${alert.app}/${alert.environment}] ${label}: ${alert.name}: ${alert.message.slice(0, 200)}${link}`,
  };
}

/**
 * Envía la alerta. No lanza nunca: un webhook caído no debe afectar a la app.
 * @param alert Datos del error.
 * @param options URL (si falta no hace nada), timeout y `fetch` inyectable.
 * @returns true si el webhook respondió 2xx.
 */
export async function sendAlert(alert: ErrorAlert, options: AlertOptions): Promise<boolean> {
  if (!options.webhookUrl) return false;
  try {
    const response = await (options.fetch ?? fetch)(options.webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(buildAlertPayload(alert)),
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    return response.ok;
  } catch {
    return false;
  }
}
