import { checkZernioEvent, verifyZernioSignature } from "@chizpa/integrations";
import {
  applyPostWebhook,
  claimWebhookEvent,
  expireSocialAccount,
  releaseWebhookEvent,
  type PostWebhookEvent,
} from "@chizpa/publishing";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { env } from "@/lib/env";

interface AccountEvent {
  event: "account.disconnected";
  account: { accountId: string };
}

/**
 * Webhook de Zernio: estado final de los posts y cuentas desconectadas. Los
 * efectos son idempotentes, así los reintentos de Zernio no duplican nada.
 */
export async function POST(req: NextRequest) {
  const secret = env().ZERNIO_WEBHOOK_SECRET;
  if (!secret)
    return NextResponse.json(
      { error: "Webhook no configurado" },
      { status: 503 },
    );
  const raw = await req.text();
  if (
    !verifyZernioSignature(raw, req.headers.get("x-zernio-signature"), secret)
  ) {
    return NextResponse.json({ error: "Firma inválida" }, { status: 400 });
  }
  let payload: PostWebhookEvent | AccountEvent;
  try {
    payload = JSON.parse(raw) as PostWebhookEvent | AccountEvent;
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }
  const checked = checkZernioEvent(
    payload as { id?: unknown; timestamp?: unknown },
    new Date(),
    Number(env().ZERNIO_WEBHOOK_TOLERANCE_SECONDS),
  );
  if (!checked.ok) {
    return NextResponse.json({ error: "Evento inválido o vencido" }, { status: 400 });
  }
  // Reintento ya procesado: se confirma sin repetir efectos.
  if (!(await claimWebhookEvent(db, checked.eventId, payload.event))) {
    return NextResponse.json({ received: true, duplicate: true });
  }
  try {
    if (payload.event === "account.disconnected") {
      await expireSocialAccount(db, (payload as AccountEvent).account.accountId);
    } else if ("post" in payload && payload.post?.id) {
      await applyPostWebhook(db, payload);
    }
  } catch (error) {
    await releaseWebhookEvent(db, checked.eventId);
    throw error;
  }
  return NextResponse.json({ received: true });
}
