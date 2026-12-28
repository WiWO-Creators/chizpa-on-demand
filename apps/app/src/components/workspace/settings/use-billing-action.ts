"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { ApiError, apiFetch } from "@/lib/api-client";
import { useErrorMessage } from "./use-error-message";

/** Mensaje para el usuario: distingue la tarjeta rechazada del resto de errores. */
export function useBillingError() {
  const t = useTranslations("billing");
  const generic = useErrorMessage();
  return useCallback(
    (error: unknown) => {
      const declined =
        error instanceof ApiError && error.code === "CONFLICT" && typeof error.details === "object" && error.details !== null && "declineCode" in error.details;
      return declined ? t("cardDeclined") : generic(error);
    },
    [t, generic],
  );
}

/**
 * Ejecuta acciones de cobro del equipo (`POST /api/teams/:id/billing/:action`).
 * Al terminar refresca plan, facturas y créditos; los errores salen como toast.
 * @param teamId Equipo.
 * @returns `run` (devuelve `undefined` si falló) y `busy` mientras hay una acción en curso.
 */
export function useBillingAction(teamId: string) {
  const queryClient = useQueryClient();
  const billingError = useBillingError();
  const [busy, setBusy] = useState(false);

  const run = useCallback(
    async <T>(action: string, body: unknown = {}): Promise<T | undefined> => {
      setBusy(true);
      try {
        const result = await apiFetch<T>(`/api/teams/${teamId}/billing/${action}`, { method: "POST", json: body });
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["subscription", teamId] }),
          queryClient.invalidateQueries({ queryKey: ["credits", teamId] }),
        ]);
        return result;
      } catch (error) {
        toast.error(billingError(error));
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [teamId, queryClient, billingError],
  );

  return { run, busy };
}
