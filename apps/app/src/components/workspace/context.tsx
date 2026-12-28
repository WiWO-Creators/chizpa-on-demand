"use client";
import { createContext, useContext } from "react";
import type { TeamSummary } from "@/lib/account-types";

export interface WorkspaceBrand {
  id: string;
  name: string;
  iconColor: string;
  timezone: string;
}

export interface BrandOption {
  id: string;
  name: string;
  iconColor: string;
  websiteUrl: string | null;
}

export interface WorkspaceUser {
  id: string;
  name: string;
  email: string;
  locale: string;
  timezone: string;
  /** Staff actuando como sí mismo: ve el enlace al panel. */
  isStaff: boolean;
}

export interface WorkspaceTeam {
  id: string;
  role: "owner" | "admin" | "member";
  teams: TeamSummary[];
}

export interface WorkspaceValue {
  brand: WorkspaceBrand;
  brands: BrandOption[];
  user: WorkspaceUser;
  team: WorkspaceTeam;
  credits: { available: number; reserved: number };
}

export interface WorkspaceContextValue extends WorkspaceValue {
  /** Actualiza el saldo mostrado (lo informa el agente en vivo). */
  setCredits(credits: WorkspaceValue["credits"]): void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export const WorkspaceProvider = WorkspaceContext.Provider;

/**
 * Datos de la marca, usuario y equipo del workspace actual.
 * @throws Error si se usa fuera de WorkspaceShell.
 */
export function useWorkspace(): WorkspaceContextValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace debe usarse dentro de WorkspaceShell");
  return value;
}
