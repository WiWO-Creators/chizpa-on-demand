import { withinRateLimit, tooManyRequests } from "../../lib/request-guard";
import { findOrders, parseLookup, toPublicOrder } from "../../lib/stripe-orders";

const MAX_LOOKUPS_PER_MINUTE = 20;
const ONE_MINUTE_MS = 60_000;

export async function GET(request: Request) {
  if (!withinRateLimit(request, "order-status", MAX_LOOKUPS_PER_MINUTE, ONE_MINUTE_MS)) return tooManyRequests();
  const params = new URL(request.url).searchParams;
  const query = (params.get("q") || params.get("email") || params.get("code") || params.get("session_id") || "").trim();
  if (!query || query.length > 320) {
    return Response.json({ error: "Escribe tu mail o el código del pedido." }, { status: 400 });
  }

  try {
    const exposeSession = parseLookup(query).kind === "session";
    const orders = (await findOrders(query)).map((order) => toPublicOrder(order, exposeSession));
    if (!orders.length) return Response.json({ orders: [], error: "No encontramos un pedido con esos datos." }, { status: 404 });
    return Response.json({ order: orders[0], orders }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error && error.message === "stripe_not_configured"
      ? "Stripe todavía no está configurado."
      : "No pudimos buscar tu pedido.";
    return Response.json({ error: message }, { status: 503 });
  }
}
