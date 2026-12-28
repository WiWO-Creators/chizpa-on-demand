"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/input";
import { useErrorMessage } from "@/components/workspace/settings/use-error-message";
import { apiFetch } from "@/lib/api-client";
import type { StaffTeamMember } from "@/lib/staff-types";

const MIN_REASON = 5;

/** Abre una sesión como el miembro tras registrar el motivo. */
export function ImpersonateButton({ member }: { member: StaffTeamMember }) {
  const t = useTranslations("staff.impersonate");
  const tCommon = useTranslations("common");
  const errorMessage = useErrorMessage();
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);

  async function start(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    try {
      await apiFetch("/api/staff/impersonate", { method: "POST", json: { userId: member.userId, reason } });
      // Recarga completa: la cookie de sesión ahora es la del usuario.
      window.location.assign("/");
    } catch (error) {
      toast.error(errorMessage(error));
      setPending(false);
    }
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          {t("open")}
        </Button>
      </DialogTrigger>
      <DialogContent title={t("title", { email: member.email })} closeLabel={tCommon("close")} className="w-[min(92vw,28rem)]">
        <form onSubmit={start} className="mt-4 grid gap-4">
          <p className="text-sm text-muted-foreground">{t("description")}</p>
          <Field id="staff-impersonate-reason" label={t("reason")}>
            <Textarea id="staff-impersonate-reason" required minLength={MIN_REASON} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
          <Button type="submit" disabled={pending || reason.trim().length < MIN_REASON} className="justify-self-end">
            {t("submit")}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
