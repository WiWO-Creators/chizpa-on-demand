"use client";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-client";
import { canBilling } from "@/lib/billing/permissions";
import { useWorkspace } from "../context";
import type { SubscriptionResponse } from "./billing-types";
import { InvoiceList } from "./invoice-list";
import { PlanCard } from "./plan-card";

type Source = "plan" | "daily_bonus" | "topup" | "referral" | "admin" | "trial" | "extra";
type TxType = "grant" | "reserve" | "capture" | "release" | "expire" | "adjust";

interface CreditsResponse {
  available: number;
  reserved: number;
  grants: { id: string; source: Source; granted: number; remaining: number; expiresAt: string | null }[];
  history: { id: string; type: TxType; amount: number; balanceAfter: number; note: string | null; operation: string | null; createdAt: string }[];
  nextCursor?: string;
}

/** Plan, saldo, créditos por vencer, movimientos y facturas del equipo. */
export function CreditsSection() {
  const { team } = useWorkspace();
  const credits = useInfiniteQuery({
    queryKey: ["credits", team.id],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiFetch<CreditsResponse>(`/api/teams/${team.id}/credits${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ""}`),
    getNextPageParam: (last) => last.nextCursor,
  });
  const subscription = useQuery({
    queryKey: ["subscription", team.id],
    queryFn: () => apiFetch<SubscriptionResponse>(`/api/teams/${team.id}/subscription`),
  });
  const first = credits.data?.pages[0];

  return (
    <div className="grid gap-8">
      <PlanCard data={subscription.data} teamId={team.id} canManage={canBilling(team.role, "change-plan")} />
      {first && <BalanceTiles available={first.available} reserved={first.reserved} />}
      {first && <GrantList grants={first.grants} />}
      <History
        items={credits.data?.pages.flatMap((page) => page.history) ?? []}
        hasMore={credits.hasNextPage}
        loading={credits.isFetchingNextPage}
        onMore={() => credits.fetchNextPage()}
      />
      {subscription.data && subscription.data.invoices.length > 0 && (
        <InvoiceList
          teamId={team.id}
          items={subscription.data.invoices}
          nextCursor={subscription.data.nextCursor}
          canRetry={canBilling(team.role, "retry-payment")}
        />
      )}
    </div>
  );
}

/** Créditos disponibles y reservados por operaciones en curso. */
function BalanceTiles({ available, reserved }: { available: number; reserved: number }) {
  const t = useTranslations("billing");
  const format = useFormatter();
  const tiles = [
    { label: t("available"), value: available },
    { label: t("reserved"), value: reserved },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3">
      {tiles.map((tile) => (
        <div key={tile.label} className="rounded-card bg-muted p-4">
          <dt className="text-sm text-muted-foreground">{tile.label}</dt>
          <dd className="font-display text-2xl font-bold">{format.number(tile.value, { maximumFractionDigits: 2 })}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Grants abiertos, ordenados por vencimiento. */
function GrantList({ grants }: { grants: CreditsResponse["grants"] }) {
  const t = useTranslations("billing");
  const format = useFormatter();
  if (grants.length === 0) return null;
  return (
    <section>
      <h4 className="mb-3 font-semibold">{t("grantsTitle")}</h4>
      <ul className="divide-y divide-border rounded-card border border-border">
        {grants.map((grant) => (
          <li key={grant.id} className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
            <span className="font-semibold">{t(`sources.${grant.source}`)}</span>
            <span className="text-muted-foreground">
              {grant.expiresAt ? t("expiresOn", { date: format.dateTime(new Date(grant.expiresAt), { dateStyle: "medium" }) }) : t("noExpiry")}
            </span>
            <span className="tabular-nums">{t("remainingOf", { remaining: format.number(grant.remaining), granted: format.number(grant.granted) })}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface HistoryProps {
  items: CreditsResponse["history"];
  hasMore: boolean;
  loading: boolean;
  onMore: () => void;
}

/** Movimientos del ledger, paginados por cursor. */
function History({ items, hasMore, loading, onMore }: HistoryProps) {
  const t = useTranslations("billing");
  const format = useFormatter();
  return (
    <section>
      <h4 className="mb-3 font-semibold">{t("historyTitle")}</h4>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("historyEmpty")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-card border border-border">
          {items.map((item) => (
            <li key={item.id} className="grid grid-cols-[1fr_auto_auto] items-center gap-4 px-4 py-3 text-sm">
              <span>
                <span className="font-semibold">{t(`types.${item.type}`)}</span>
                {item.operation ? <span className="text-muted-foreground"> · {item.operation}</span> : null}
              </span>
              <span className="text-muted-foreground">{format.dateTime(new Date(item.createdAt), { dateStyle: "short", timeStyle: "short" })}</span>
              <span className={item.amount < 0 ? "tabular-nums text-destructive" : "tabular-nums"}>
                {format.number(item.amount, { signDisplay: "exceptZero", maximumFractionDigits: 2 })}
              </span>
            </li>
          ))}
        </ul>
      )}
      {hasMore && (
        <Button variant="ghost" size="sm" className="mt-3" disabled={loading} onClick={onMore}>
          {t("loadMore")}
        </Button>
      )}
    </section>
  );
}
