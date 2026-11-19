"use client";
import { ONBOARDING_DONE, type OnboardingStep } from "@chizpa/shared";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { agentFetch } from "@/lib/agent/client";
import { apiFetch } from "@/lib/api-client";
import { ONBOARDING_EXIT_VIEW, stepHref } from "@/lib/onboarding";

export { NEW_BRAND, stepHref } from "@/lib/onboarding";

/**
 * Encola (o reutiliza, si ya corre) el research de la web de la marca.
 * @param brandId Marca con `websiteUrl` guardada.
 * @throws AppError si el agente rechaza la URL o no responde.
 */
export async function startResearch(brandId: string): Promise<void> {
  await agentFetch(brandId, `/v1/brands/${brandId}/research`, {
    method: "POST",
    body: "{}",
  });
}

/**
 * Navegación del onboarding: guarda el paso en la marca (para retomarlo) y
 * lo abre. `done` cierra el onboarding y entra al workspace.
 * @returns `advance(brandId, step)`; lanza ApiError si no se pudo guardar.
 */
export function useOnboardingNav() {
  const router = useRouter();
  const advance = useCallback(
    async (brandId: string, step: OnboardingStep | typeof ONBOARDING_DONE) => {
      await apiFetch(`/api/brands/${brandId}/onboarding`, {
        method: "PUT",
        json: { step },
      });
      router.push(
        step === ONBOARDING_DONE
          ? `/workspace/${brandId}/${ONBOARDING_EXIT_VIEW}`
          : stepHref(brandId, step),
      );
    },
    [router],
  );
  return { advance };
}
