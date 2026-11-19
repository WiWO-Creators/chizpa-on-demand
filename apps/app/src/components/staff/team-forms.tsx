"use client";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { apiFetch } from "@/lib/api-client";
import type { StaffTeamDetail } from "@/lib/staff-types";

interface FormProps {
  onSaved(detail: StaffTeamDetail): void;
}

/**
 * Convierte el campo de límite: vacío = usar el plan.
 * @param value Texto del input.
 * @returns null, o el entero (-1 = ilimitado); NaN si no es un entero.
 */
function parseLimit(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  return /^-?\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
}

/** Suma (positivo) o descuenta (negativo) créditos con motivo obligatorio. */
export function CreditAdjustForm({ teamId, onSaved }: FormProps & { teamId: string }) {
  const t = useTranslations("staff.creditsForm");
  const errorMessage = useErrorMessage();
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const save = useMutation({
    mutationFn: () =>
      apiFetch<StaffTeamDetail>(`/api/staff/teams/${teamId}/credits`, {
        method: "POST",
        json: { credits: Number(amount), reason },
      }),
    onSuccess: (detail) => {
      onSaved(detail);
      setAmount("");
      setReason("");
      toast.success(t("saved"));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const valid = Number.isFinite(Number(amount)) && Number(amount) !== 0 && reason.trim().length >= 5;

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) save.mutate();
      }}
    >
      <Field id="staff-credits-amount" label={t("amount")} hint={t("amountHint")}>
        <Input id="staff-credits-amount" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
      </Field>
      <Field id="staff-credits-reason" label={t("reason")}>
        <Input id="staff-credits-reason" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
      </Field>
      <Button type="submit" disabled={!valid || save.isPending} className="justify-self-start">
        {t("submit")}
      </Button>
    </form>
  );
}

/** Ajusta los límites de marcas y miembros por sobre el plan. */
export function QuotaForm({ team, onSaved }: FormProps & { team: StaffTeamDetail }) {
  const t = useTranslations("staff.quotaForm");
  const errorMessage = useErrorMessage();
  const [brands, setBrands] = useState(team.overrides.maxBrands?.toString() ?? "");
  const [members, setMembers] = useState(team.overrides.maxMembers?.toString() ?? "");
  const [reason, setReason] = useState("");
  const maxBrands = parseLimit(brands);
  const maxMembers = parseLimit(members);
  const save = useMutation({
    mutationFn: () =>
      apiFetch<StaffTeamDetail>(`/api/staff/teams/${team.id}/quotas`, {
        method: "PATCH",
        json: { maxBrands, maxMembers, reason },
      }),
    onSuccess: (detail) => {
      onSaved(detail);
      setReason("");
      toast.success(t("saved"));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const valid = !Number.isNaN(maxBrands) && !Number.isNaN(maxMembers) && reason.trim().length >= 5;

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) save.mutate();
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field id="staff-quota-brands" label={t("brands")} error={Number.isNaN(maxBrands) ? t("invalid") : undefined}>
          <Input id="staff-quota-brands" inputMode="numeric" placeholder={t("plan")} value={brands} onChange={(event) => setBrands(event.target.value)} />
        </Field>
        <Field id="staff-quota-members" label={t("members")} error={Number.isNaN(maxMembers) ? t("invalid") : undefined}>
          <Input id="staff-quota-members" inputMode="numeric" placeholder={t("plan")} value={members} onChange={(event) => setMembers(event.target.value)} />
        </Field>
      </div>
      <p className="text-xs text-muted-foreground">{t("hint")}</p>
      <Field id="staff-quota-reason" label={t("reason")}>
        <Input id="staff-quota-reason" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
      </Field>
      <Button type="submit" disabled={!valid || save.isPending} className="justify-self-start">
        {t("submit")}
      </Button>
    </form>
  );
}
