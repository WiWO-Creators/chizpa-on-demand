"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback } from "react";

export const SETTINGS_SECTIONS = ["account", "workspace", "brands", "team", "credits", "referrals"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/**
 * Sección de configuración abierta según `?settings=` (null si está cerrada).
 */
export function useSettingsSection(): SettingsSection | null {
  const value = useSearchParams().get("settings");
  return (SETTINGS_SECTIONS as readonly string[]).includes(value ?? "") ? (value as SettingsSection) : null;
}

/**
 * Construye enlaces que abren (o cierran, con null) el modal de configuración
 * conservando la ruta y los demás parámetros.
 */
export function useSettingsHref() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  return useCallback(
    (section: SettingsSection | null) => {
      const next = new URLSearchParams(searchParams);
      if (section) next.set("settings", section);
      else next.delete("settings");
      const query = next.toString();
      return query ? `${pathname}?${query}` : pathname;
    },
    [pathname, searchParams],
  );
}
