"use client";
import { useQueryClient } from "@tanstack/react-query";
import { Archive } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { BrandAvatar } from "@/components/brand-avatar";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-client";
import { type BrandOption, useWorkspace } from "../context";
import { useErrorMessage } from "./use-error-message";
import { useQuotas } from "./use-quotas";

/** Marcas del equipo con uso del plan y archivado (solo dueños y admins). */
export function BrandsSection() {
  const t = useTranslations("settings.brands");
  const router = useRouter();
  const queryClient = useQueryClient();
  const errorMessage = useErrorMessage();
  const { brand, brands, team } = useWorkspace();
  const quotas = useQuotas(team.id);
  const canManage = team.role === "owner" || team.role === "admin";
  const [busyId, setBusyId] = useState<string | null>(null);

  async function archive(option: BrandOption) {
    if (!window.confirm(t("archiveConfirm", { name: option.name }))) return;
    setBusyId(option.id);
    try {
      await apiFetch(`/api/brands/${option.id}`, { method: "DELETE" });
      await queryClient.invalidateQueries({ queryKey: ["quotas", team.id] });
      if (option.id === brand.id) router.push("/brands");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusyId(null);
    }
  }

  const usage = quotas.data?.brands;
  return (
    <div className="grid gap-4">
      {usage ? (
        <p className="text-sm text-muted-foreground">
          {usage.limit < 0
            ? t("usageUnlimited", { used: usage.currentCount })
            : t("usage", { used: usage.currentCount, limit: usage.limit })}
        </p>
      ) : null}
      {brands.length === 0 ? <p className="text-muted-foreground">{t("empty")}</p> : null}
      <ul className="divide-y divide-border rounded-2xl border border-border">
        {brands.map((option) => (
          <li key={option.id} className="flex items-center gap-3 px-4 py-3">
            <BrandAvatar name={option.name} color={option.iconColor} className="size-8 text-sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{option.name}</span>
              {option.websiteUrl ? <span className="block truncate text-xs text-muted-foreground">{option.websiteUrl}</span> : null}
            </span>
            {canManage ? (
              <Button variant="ghost" size="sm" disabled={busyId === option.id} onClick={() => archive(option)}>
                <Archive size={14} aria-hidden />
                {t("archive")}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
