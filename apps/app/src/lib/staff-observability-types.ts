/** Tipos JSON de las rutas `/api/staff/observability/*` (las fechas viajan como texto ISO). */

export type ObservabilityApp = "app" | "site" | "agent" | "worker" | "browser";
export type ObservabilityStatus = "open" | "resolved" | "ignored";

export interface StaffErrorGroup {
  id: string;
  fingerprint: string;
  app: ObservabilityApp;
  release: string | null;
  environment: string;
  name: string;
  message: string;
  count: number;
  firstSeen: string;
  lastSeen: string;
  status: ObservabilityStatus;
}

export interface StaffErrorDetail extends StaffErrorGroup {
  stack: string | null;
  context: Record<string, unknown>;
}

export interface StaffErrorList {
  groups: StaffErrorGroup[];
  total: number;
}

export interface StaffEventsResponse {
  daily: Array<{ day: string; name: string; count: number }>;
  names: Array<{ name: string; count: number }>;
}

export interface StaffFunnelResponse {
  steps: Array<{ name: string; actors: number; percentOfFirst: number }>;
}
