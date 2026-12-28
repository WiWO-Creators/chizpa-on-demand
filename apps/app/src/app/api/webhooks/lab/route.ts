import { schema } from "@chizpa/db";
import { LAB_WEBHOOK_DEFAULT_TOLERANCE_SECONDS, type LabWebhookEvent, parseLabEvent, parseLabWebhookSecrets, verifyLabSignature } from "@chizpa/integrations";
import { claimWebhookEvent, releaseWebhookEvent } from "@chizpa/publishing";
import { eq } from "drizzle-orm";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { observability } from "@/lib/observability";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Estados del asset en los que un cobro de Lab todavía es esperable (el worker sigue en el trabajo o ya lo entregó). */
const EXPECTED_STATUSES = new Set(["pending", "processing", "ready"]);

/**
 * Lee la ventana de tolerancia configurada.
 * @returns Segundos; el valor por defecto de Lab si la variable no es válida.
 */
function toleranceSeconds(): number {
  const seconds = Number(env().LAB_WEBHOOK_TOLERANCE_SECONDS);
  return Number.isInteger(seconds) && seconds > 0 ? seconds : LAB_WEBHOOK_DEFAULT_TOLERANCE_SECONDS;
}

/**
 * Detecta un cobro de Lab sin entrega: el trabajo terminó con cargo pero el asset de
 * Chizpa no existe o quedó fallido, de modo que el costo fue absorbido sin ingreso.
 * Lo avisa a observabilidad para conciliarlo; no cambia nada en los créditos del usuario.
 * @param event Evento ya firmado y validado.
 */
async function flagUndeliveredCharge(event: LabWebhookEvent): Promise<void> {
  if (event.event !== "job.succeeded" || event.chargedMilli <= 0) return;
  let status: string | undefined;
  if (event.externalRef && UUID.test(event.externalRef)) {
    const [asset] = await db.select({ status: schema.creativeAssets.status }).from(schema.creativeAssets).where(eq(schema.creativeAssets.id, event.externalRef));
    status = asset?.status;
  }
  if (status && EXPECTED_STATUSES.has(status)) return;
  await observability().captureError(new Error("Lab cobró un trabajo cuyo asset no se entregó"), {
    source: "lab-webhook",
    jobId: event.jobId,
    externalRef: event.externalRef,
    chargedMilli: event.chargedMilli,
    assetStatus: status ?? "missing",
  });
}

/**
 * Webhook de WiwoLab. Es un acelerador, no la fuente de verdad: el worker espera el
 * trabajo por polling y es quien captura o libera los créditos. Aquí solo se verifica la
 * firma (HMAC en tiempo constante, ventana de repetición, rotación con varios secretos),
 * se descartan los reintentos ya procesados y se alerta de cobros sin entrega.
 */
export async function POST(req: NextRequest) {
  const secrets = parseLabWebhookSecrets(env().LAB_WEBHOOK_SECRET);
  if (secrets.length === 0) return NextResponse.json({ error: "Webhook no configurado" }, { status: 503 });
  const raw = await req.text();
  if (!verifyLabSignature(raw, req.headers.get("lab-signature"), secrets, new Date(), toleranceSeconds())) {
    return NextResponse.json({ error: "Firma inválida o vencida" }, { status: 400 });
  }
  const event = parseLabEvent(raw);
  if (!event) return NextResponse.json({ error: "Evento inválido" }, { status: 400 });
  // El id sale del cuerpo firmado: la cabecera `Lab-Event-Id` no está cubierta por la firma.
  const eventId = `lab:${event.eventId}`;
  if (!(await claimWebhookEvent(db, eventId, `lab.${event.event}`))) {
    return NextResponse.json({ received: true, duplicate: true });
  }
  try {
    await flagUndeliveredCharge(event);
  } catch (error) {
    await releaseWebhookEvent(db, eventId);
    throw error;
  }
  return NextResponse.json({ received: true });
}
