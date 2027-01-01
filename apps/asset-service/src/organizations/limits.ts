/**
 * Organisation limits (ADR-101). Also enforced by the database triggers of migration
 * 20270113000000_organizations: change both together.
 */
export const ORGANIZATION_LIMITS = {
  /** Facilities (branches) one organisation may have. */
  facilitiesPerOrganization: 3,
  /** Equipment units a facility may hold, decommissioned units not counted. */
  equipmentPerFacility: 6,
} as const;
