"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";
import { useWorkspace } from "../context";
import { authErrorCode } from "./auth-error";
import { useErrorMessage } from "./use-error-message";
import { useQuotas } from "./use-quotas";

const ROLES = ["member", "admin", "owner"] as const;
type Role = (typeof ROLES)[number];
const SELECT_CLASS = "h-9 rounded-xl border border-border bg-card px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-lime";

/**
 * Carga el equipo completo (miembros e invitaciones) desde Better Auth.
 * @param teamId Equipo.
 */
function useTeam(teamId: string) {
  return useQuery({
    queryKey: ["team", teamId],
    queryFn: async () => {
      const { data, error } = await authClient.organization.getFullOrganization({ query: { organizationId: teamId } });
      if (error) throw new Error(authErrorCode(error));
      return data;
    },
  });
}

/** Miembros, invitaciones pendientes, roles y nuevas invitaciones. */
export function TeamSection() {
  const t = useTranslations("settings.team");
  const tCommon = useTranslations("common");
  const errorMessage = useErrorMessage();
  const queryClient = useQueryClient();
  const { team, user } = useWorkspace();
  const canManage = team.role === "owner" || team.role === "admin";
  const teamQuery = useTeam(team.id);
  const quotas = useQuotas(team.id);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [inviting, setInviting] = useState(false);

  /** Ejecuta una acción de Better Auth y refresca equipo y cuotas. */
  async function run(action: () => Promise<{ error: { code?: string; status?: number } | null }>) {
    const { error } = await action();
    if (error) {
      toast.error(errorMessage(authErrorCode(error)));
      return false;
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["team", team.id] }),
      queryClient.invalidateQueries({ queryKey: ["quotas", team.id] }),
    ]);
    return true;
  }

  async function invite(event: React.FormEvent) {
    event.preventDefault();
    setInviting(true);
    const target = email.trim();
    const ok = await run(() => authClient.organization.inviteMember({ email: target, role, organizationId: team.id }));
    setInviting(false);
    if (!ok) return;
    toast.success(t("inviteSent", { email: target }));
    setEmail("");
  }

  if (teamQuery.isPending) return <p className="text-muted-foreground">{tCommon("loading")}</p>;
  if (teamQuery.isError || !teamQuery.data) return <p className="text-destructive">{tCommon("errorBody")}</p>;

  const { members, invitations } = teamQuery.data;
  const pending = invitations.filter((item) => item.status === "pending");
  const usage = quotas.data?.members;

  return (
    <div className="grid gap-8">
      {canManage ? (
        <form onSubmit={invite} className="flex flex-wrap items-end gap-2">
          <label className="grid min-w-60 flex-1 gap-1.5 text-sm font-semibold">
            {t("inviteEmail")}
            <Input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          <label className="grid gap-1.5 text-sm font-semibold">
            {t("role")}
            <select value={role} onChange={(event) => setRole(event.target.value as Role)} className={`${SELECT_CLASS} h-10`}>
              {ROLES.filter((value) => value !== "owner" || team.role === "owner").map((value) => (
                <option key={value} value={value}>
                  {t(`roles.${value}`)}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" disabled={inviting || !email.trim() || usage?.allowed === false}>
            {t("invite")}
          </Button>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">{t("noPermission")}</p>
      )}

      <section className="grid gap-3">
        <div className="flex items-baseline justify-between gap-4">
          <h4 className="font-semibold">{t("members")}</h4>
          {usage ? (
            <span className="text-sm text-muted-foreground">
              {usage.limit < 0
                ? t("usageUnlimited", { used: usage.currentCount })
                : t("usage", { used: usage.currentCount, limit: usage.limit })}
            </span>
          ) : null}
        </div>
        <ul className="divide-y divide-border rounded-2xl border border-border">
          {members.map((item) => {
            const isSelf = item.userId === user.id;
            const editable = canManage && !isSelf && (item.role !== "owner" || team.role === "owner");
            return (
              <li key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">
                    {item.user.name}
                    {isSelf ? <span className="ml-2 text-xs font-normal text-muted-foreground">{t("you")}</span> : null}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">{item.user.email}</span>
                </span>
                {editable ? (
                  <>
                    <select
                      aria-label={t("role")}
                      value={item.role}
                      className={SELECT_CLASS}
                      onChange={(event) =>
                        run(() =>
                          authClient.organization.updateMemberRole({ memberId: item.id, role: event.target.value as Role, organizationId: team.id }),
                        )
                      }
                    >
                      {ROLES.filter((value) => value !== "owner" || team.role === "owner").map((value) => (
                        <option key={value} value={value}>
                          {t(`roles.${value}`)}
                        </option>
                      ))}
                    </select>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        window.confirm(t("removeConfirm", { name: item.user.name })) &&
                        run(() => authClient.organization.removeMember({ memberIdOrEmail: item.id, organizationId: team.id }))
                      }
                    >
                      {t("remove")}
                    </Button>
                  </>
                ) : (
                  <span className="text-sm text-muted-foreground">{t(`roles.${item.role as Role}`)}</span>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {pending.length > 0 ? (
        <section className="grid gap-3">
          <h4 className="font-semibold">{t("pending")}</h4>
          <ul className="divide-y divide-border rounded-2xl border border-border">
            {pending.map((item) => (
              <li key={item.id} className="flex items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1 truncate">{item.email}</span>
                <span className="text-sm text-muted-foreground">{t(`roles.${item.role as Role}`)}</span>
                {canManage ? (
                  <Button variant="ghost" size="sm" onClick={() => run(() => authClient.organization.cancelInvitation({ invitationId: item.id }))}>
                    {t("revoke")}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
