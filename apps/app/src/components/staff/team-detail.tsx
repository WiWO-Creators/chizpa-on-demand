"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { apiFetch } from "@/lib/api-client";
import type { StaffTeamDetail } from "@/lib/staff-types";
import { CreditAdjustForm, QuotaForm } from "./team-forms";
import { ImpersonateButton } from "./impersonate-button";

/** Ficha del equipo: saldo, límites, miembros y ajustes recientes. */
export function TeamDetail({ teamId }: { teamId: string }) {
  const t = useTranslations("staff.team");
  const format = useFormatter();
  const errorMessage = useErrorMessage();
  const client = useQueryClient();
  const queryKey = ["staff", "team", teamId];
  const detail = useQuery({ queryKey, queryFn: () => apiFetch<StaffTeamDetail>(`/api/staff/teams/${teamId}`) });

  if (detail.isPending) return <p className="text-muted-foreground">{t("loading")}</p>;
  if (detail.isError) return <p role="alert" className="text-destructive">{errorMessage(detail.error)}</p>;
  const team = detail.data;
  const onSaved = (next: StaffTeamDetail) => client.setQueryData(queryKey, next);
  const number = (value: number) => format.number(value, { maximumFractionDigits: 2 });
  const limitLabel = (limit: number) => (limit < 0 ? "∞" : String(limit));

  return (
    <article aria-label={team.name} className="grid gap-6">
      <header>
        <h2 className="font-display text-2xl font-bold">{team.name}</h2>
        <p className="text-sm text-muted-foreground">
          {t("meta", { plan: team.planName, date: format.dateTime(new Date(team.createdAt), { dateStyle: "medium" }) })}
        </p>
      </header>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="grid gap-4 rounded-card border border-border bg-card p-5">
          <div>
            <h3 className="font-semibold">{t("credits")}</h3>
            <p className="mt-1 text-2xl font-bold tabular-nums">{number(team.credits.available)}</p>
            <p className="text-xs text-muted-foreground">{t("reserved", { count: number(team.credits.reserved) })}</p>
          </div>
          <CreditAdjustForm teamId={team.id} onSaved={onSaved} />
        </section>
        <section className="grid gap-4 rounded-card border border-border bg-card p-5">
          <div>
            <h3 className="font-semibold">{t("quotas")}</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("usage", {
                brands: team.quotas.brands.currentCount,
                brandsLimit: limitLabel(team.quotas.brands.limit),
                members: team.quotas.members.currentCount,
                membersLimit: limitLabel(team.quotas.members.limit),
              })}
            </p>
          </div>
          <QuotaForm team={team} onSaved={onSaved} />
        </section>
      </div>

      <section className="grid gap-3">
        <h3 className="font-semibold">{t("members")}</h3>
        <ul className="divide-y divide-border rounded-card border border-border bg-card">
          {team.members.map((member) => (
            <li key={member.userId} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{member.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {member.email} · {t(`roles.${member.role === "owner" || member.role === "admin" ? member.role : "member"}`)}
                </p>
              </div>
              {member.isStaff ? (
                <span className="text-xs text-muted-foreground">{t("staffMember")}</span>
              ) : (
                <ImpersonateButton member={member} />
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="grid gap-3">
        <h3 className="font-semibold">{t("history")}</h3>
        {team.history.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("historyEmpty")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-card border border-border bg-card">
            {team.history.map((row) => (
              <li key={row.id} className="flex items-baseline gap-3 px-4 py-3 text-sm">
                <span className={row.credits < 0 ? "font-semibold text-destructive tabular-nums" : "font-semibold tabular-nums"}>
                  {row.credits > 0 ? "+" : ""}
                  {number(row.credits)}
                </span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{row.note ?? "—"}</span>
                <time dateTime={row.createdAt} className="shrink-0 text-xs text-muted-foreground">
                  {format.dateTime(new Date(row.createdAt), { dateStyle: "medium", timeStyle: "short" })}
                </time>
              </li>
            ))}
          </ul>
        )}
      </section>
    </article>
  );
}
