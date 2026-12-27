import 'server-only';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { supabaseServer } from './supabase/server';

export const ROLES = ['TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER', 'SYSTEM_ADMIN'] as const;
export type Role = (typeof ROLES)[number];

export interface Session {
  userId: string;
  email: string | null;
  companyId: string | null;
  roles: Role[];
  accessToken: string;
}

/**
 * The signed-in user, verified with Supabase Auth (getUser), plus the access token the services
 * verify again on every call. Tenant and roles come from app_metadata (admin-assigned).
 */
export const getSession = cache(async (): Promise<Session | null> => {
  const supabase = await supabaseServer();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return null;
  const { data } = await supabase.auth.getSession();
  if (!data.session) return null;
  const meta = (userData.user.app_metadata ?? {}) as { company_id?: string; assurance_roles?: string[] };
  return {
    userId: userData.user.id,
    email: userData.user.email ?? null,
    companyId: meta.company_id ?? null,
    roles: (meta.assurance_roles ?? []).filter((r): r is Role => (ROLES as readonly string[]).includes(r)),
    accessToken: data.session.access_token,
  };
});

export async function requireSession(): Promise<Session> {
  const s = await getSession();
  if (!s) redirect('/login');
  return s;
}

export const hasRole = (s: Session, ...roles: Role[]): boolean => s.roles.some((r) => roles.includes(r));
