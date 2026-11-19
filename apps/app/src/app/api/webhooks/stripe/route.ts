import { NextResponse, type NextRequest } from "next/server";
import { claimEvent, handleStripeEvent, unclaimEvent } from "@/lib/billing/webhook";
import { stripe } from "@/lib/billing/stripe";
import { db } from "@/lib/db";
import { env } from "@/lib/env";

/**
 * Webhook de Stripe: verifica la firma, deduplica por ID de evento y procesa.
 * Si el procesamiento falla se libera el evento y se responde 500 para que
 * Stripe reintente.
 */
export async function POST(req: NextRequest) {
  const secret = env().STRIPE_WEBHOOK_SECRET;
  if (!secret || !env().STRIPE_SECRET_KEY) return NextResponse.json({ error: "Webhook no configurado" }, { status: 503 });
  const signature = req.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Falta la firma" }, { status: 400 });

  const client = stripe();
  let event;
  try {
    event = await client.webhooks.constructEventAsync(await req.text(), signature, secret);
  } catch {
    return NextResponse.json({ error: "Firma inválida" }, { status: 400 });
  }

  if (!(await claimEvent(db, event))) return NextResponse.json({ received: true, duplicate: true });
  try {
    await handleStripeEvent({ db, stripe: client }, event);
  } catch (error) {
    console.error(`Fallo procesando ${event.type} ${event.id}`, error);
    await unclaimEvent(db, event.id);
    return NextResponse.json({ error: "Procesamiento fallido" }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}
