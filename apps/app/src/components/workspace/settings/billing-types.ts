export type SubscriptionStatus = "active" | "trialing" | "past_due" | "paused" | "canceled" | "incomplete";
export type InvoiceStatus = "open" | "paid" | "void" | "uncollectible";

export interface InvoiceItem {
  id: string;
  number: string | null;
  amountMinor: number;
  currency: string;
  status: InvoiceStatus;
  pdfUrl: string | null;
  hostedUrl: string | null;
  issuedAt: string;
}

/** Respuesta de `GET /api/teams/:id/subscription`. */
export interface SubscriptionResponse {
  subscription: {
    plan: { code: string; name: string; monthlyCredits: number };
    cadence: string;
    status: SubscriptionStatus;
    currentPeriodEnd: string | null;
    cancelAt: string | null;
    pausedAt: string | null;
    pending: { plan: { code: string; name: string }; cadence: string } | null;
  } | null;
  invoices: InvoiceItem[];
  nextCursor?: string;
  stripeConfigured: boolean;
}

/** Respuesta de `POST .../billing/preview-plan-change`. */
export interface PlanChangePreview {
  kind: "upgrade" | "downgrade";
  dueNowMinor: number;
  currency: string;
  effectiveAt: string | null;
}
