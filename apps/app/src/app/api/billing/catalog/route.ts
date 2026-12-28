import { authed } from "@/lib/api";
import { billingCatalog } from "@/lib/billing/queries";

/** Planes con precios por cadencia y paquetes de créditos. */
export const GET = authed(async () => billingCatalog());
