/** Assurance roles (ADR-009). Mirrors the `AssuranceRole` enum of the assurance schema. */
export const ASSURANCE_ROLES = ['TECHNICIAN', 'MAINTENANCE_SUPERVISOR', 'HVAC_ENGINEER', 'FACILITY_MANAGER', 'SYSTEM_ADMIN'] as const;
export type AssuranceRoleName = (typeof ASSURANCE_ROLES)[number];

/**
 * Who is calling, after the token is verified. Every query a service runs is scoped by
 * `companyId` taken from here, never from the request body or query string.
 */
export interface Principal {
  kind: 'user' | 'service';
  /** Supabase user id (JWT sub) or `service:<name>`. Written to created_by / actor_id columns. */
  id: string;
  companyId: string;
  roles: AssuranceRoleName[];
  email: string | null;
  /** Original bearer token; forwarded when a user request fans out to another service. */
  token: string;
}

export function hasAnyRole(p: Principal, roles: readonly AssuranceRoleName[]): boolean {
  return roles.length === 0 || p.roles.some((r) => roles.includes(r));
}
