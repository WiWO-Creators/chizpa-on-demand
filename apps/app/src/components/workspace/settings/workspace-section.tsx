"use client";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";
import { useWorkspace } from "../context";
import { authErrorCode } from "./auth-error";
import { useErrorMessage } from "./use-error-message";
import { WorkspaceStats } from "./workspace-stats";

const SELECT_CLASS =
  "h-10 w-full rounded-xl border border-border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-lime";

/** Nombre del equipo actual y cambio de equipo activo. */
export function WorkspaceSection() {
  const t = useTranslations("settings");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const { team } = useWorkspace();
  const current = team.teams.find((option) => option.id === team.id);
  const canManage = team.role === "owner" || team.role === "admin";
  const [name, setName] = useState(current?.name ?? "");
  const [saving, setSaving] = useState(false);

  async function rename(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    const { error } = await authClient.organization.update({
      organizationId: team.id,
      data: { name: name.trim() },
    });
    setSaving(false);
    if (error) return void toast.error(errorMessage(authErrorCode(error)));
    toast.success(tCommon("saved"));
    router.refresh();
  }

  async function switchTeam(organizationId: string) {
    const { error } = await authClient.organization.setActive({
      organizationId,
    });
    if (error) return void toast.error(errorMessage(authErrorCode(error)));
    router.push("/brands");
    router.refresh();
  }

  return (
    <div className="grid gap-8">
      <WorkspaceStats />
      <div className="grid max-w-md gap-8">
        <form onSubmit={rename} className="grid gap-4">
          <Field
            id="settings-team-name"
            label={t("workspace.teamName")}
            hint={t("workspace.teamNameHint")}
          >
            <Input
              id="settings-team-name"
              value={name}
              maxLength={80}
              required
              disabled={!canManage}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          {canManage ? (
            <Button
              type="submit"
              disabled={saving || !name.trim() || name.trim() === current?.name}
              className="justify-self-start"
            >
              {saving ? tCommon("saving") : tCommon("save")}
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("team.noPermission")}
            </p>
          )}
        </form>
        {team.teams.length > 1 ? (
          <Field id="settings-active-team" label={t("workspace.switchTeam")}>
            <select
              id="settings-active-team"
              value={team.id}
              onChange={(event) => switchTeam(event.target.value)}
              className={SELECT_CLASS}
            >
              {team.teams.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
      </div>
    </div>
  );
}
