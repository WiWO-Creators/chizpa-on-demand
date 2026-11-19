"use client";
import { UserRoundCog } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-client";
import { useErrorMessage } from "./workspace/settings/use-error-message";

/**
 * Aviso fijo mientras el staff navega como otro usuario, con salida directa.
 * @param email Usuario impersonado.
 */
export function ImpersonationBanner({ email }: { email: string }) {
  const t = useTranslations("staff.banner");
  const errorMessage = useErrorMessage();
  const [stopping, setStopping] = useState(false);

  async function stop() {
    setStopping(true);
    try {
      await apiFetch("/api/staff/impersonate", { method: "DELETE" });
      // Recarga completa: la cookie de sesión cambió.
      window.location.assign("/staff");
    } catch (error) {
      toast.error(errorMessage(error));
      setStopping(false);
    }
  }

  return (
    <div
      role="status"
      className="fixed bottom-4 left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-pill bg-ink py-2 pr-2 pl-4 text-sm text-white shadow-xl shadow-ink/20"
    >
      <UserRoundCog size={16} aria-hidden className="shrink-0" />
      <span className="truncate">{t("label", { email })}</span>
      <Button size="sm" variant="destructive" onClick={stop} disabled={stopping}>
        {t("stop")}
      </Button>
    </div>
  );
}
