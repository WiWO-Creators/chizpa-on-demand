/** Esquemas zod de las entradas de cobro. Puros (sin servidor ni base). */
import { z } from "zod";

export const cadences = ["month", "quarter", "semester", "year"] as const;

/** Plan y cadencia de destino (alta por checkout, cambio de plan y su vista previa). */
export const planTargetSchema = z.object({
  plan: z.string().min(1).max(32),
  cadence: z.enum(cadences),
});

export const retryPaymentSchema = z.object({ invoiceId: z.uuid() });

/** Paginación del listado de facturas (cursor = `issuedAt` ISO de la última vista). */
export const invoicesQuerySchema = z.object({
  before: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(12),
});
