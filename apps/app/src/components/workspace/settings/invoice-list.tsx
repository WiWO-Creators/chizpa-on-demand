"use client";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-client";
import type { InvoiceItem } from "./billing-types";
import { useBillingAction, useBillingError } from "./use-billing-action";

interface InvoiceListProps {
  teamId: string;
  /** Primera página (viene con la suscripción). */
  items: InvoiceItem[];
  nextCursor: string | undefined;
  /** Dueño y administradores pueden reintentar un cobro. */
  canRetry: boolean;
}

interface InvoicePage {
  invoices: InvoiceItem[];
  nextCursor?: string;
}

/** Facturas con estado, descarga, reintento de cobro y paginación por cursor. */
export function InvoiceList({ teamId, items, nextCursor, canRetry }: InvoiceListProps) {
  const t = useTranslations("billing");
  const format = useFormatter();
  const billingError = useBillingError();
  const { run, busy } = useBillingAction(teamId);
  const [older, setOlder] = useState<InvoiceItem[]>([]);
  const [cursor, setCursor] = useState<string | undefined | null>(null);
  const [loading, setLoading] = useState(false);
  const nextPage = cursor === null ? nextCursor : cursor;

  async function loadMore() {
    if (!nextPage) return;
    setLoading(true);
    try {
      const page = await apiFetch<InvoicePage>(`/api/teams/${teamId}/billing/invoices?before=${encodeURIComponent(nextPage)}`);
      setOlder((current) => [...current, ...page.invoices]);
      setCursor(page.nextCursor);
    } catch (error) {
      toast.error(billingError(error));
    } finally {
      setLoading(false);
    }
  }

  async function retry(invoiceId: string) {
    if ((await run("retry-payment", { invoiceId })) !== undefined) toast.success(t("retryDone"));
  }

  const all = [...items, ...older];
  return (
    <section>
      <h4 className="mb-3 font-semibold">{t("invoicesTitle")}</h4>
      <ul className="divide-y divide-border rounded-card border border-border">
        {all.map((invoice) => {
          const link = invoice.pdfUrl ?? invoice.hostedUrl;
          return (
            <li key={invoice.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 text-sm">
              <span>{t("invoiceNumber", { number: invoice.number ?? invoice.id })}</span>
              <span className="text-muted-foreground">{format.dateTime(new Date(invoice.issuedAt), { dateStyle: "medium" })}</span>
              <span className="tabular-nums">
                {format.number(invoice.amountMinor / 100, { style: "currency", currency: invoice.currency.toUpperCase() })}
              </span>
              <span className={invoice.status === "open" || invoice.status === "uncollectible" ? "font-semibold text-destructive" : "text-muted-foreground"}>
                {t(`invoiceStatus.${invoice.status}`)}
              </span>
              <span className="flex items-center gap-3">
                {invoice.status === "open" && canRetry && (
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => retry(invoice.id)}>
                    {t("retryPayment")}
                  </Button>
                )}
                {invoice.status === "open" && invoice.hostedUrl ? (
                  <a href={invoice.hostedUrl} target="_blank" rel="noreferrer" className="font-semibold text-primary hover:underline">
                    {t("payOnline")}
                  </a>
                ) : link ? (
                  <a href={link} target="_blank" rel="noreferrer" className="font-semibold text-primary hover:underline">
                    {t("download")}
                  </a>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      {nextPage && (
        <Button variant="ghost" size="sm" className="mt-3" disabled={loading} onClick={loadMore}>
          {t("loadMore")}
        </Button>
      )}
    </section>
  );
}
