/** Tipos del panel de staff compartidos entre servidor y cliente. */

export interface TeamSearchResult {
  id: string;
  name: string;
  slug: string;
  ownerEmail: string | null;
}

export interface StaffQuota {
  allowed: boolean;
  currentCount: number;
  /** -1 = ilimitado. */
  limit: number;
  planName: string;
}

export interface StaffTeamMember {
  userId: string;
  name: string;
  email: string;
  role: string;
  isStaff: boolean;
}

export interface StaffTeamDetail {
  id: string;
  name: string;
  planName: string;
  createdAt: string;
  credits: { available: number; reserved: number };
  quotas: { brands: StaffQuota; members: StaffQuota };
  /** null = usa el plan; -1 = ilimitado. */
  overrides: { maxBrands: number | null; maxMembers: number | null };
  members: StaffTeamMember[];
  history: { id: string; type: string; credits: number; note: string | null; createdAt: string }[];
}
