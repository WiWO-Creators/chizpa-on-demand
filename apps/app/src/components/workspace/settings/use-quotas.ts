"use client";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api-client";

export interface QuotaView {
  allowed: boolean;
  currentCount: number;
  limit: number;
  planName: string;
}

/**
 * Uso frente a límites del plan del equipo.
 * @param teamId Equipo.
 */
export function useQuotas(teamId: string) {
  return useQuery({
    queryKey: ["quotas", teamId],
    queryFn: () => apiFetch<{ brands: QuotaView; members: QuotaView }>(`/api/teams/${teamId}/quotas`),
  });
}
