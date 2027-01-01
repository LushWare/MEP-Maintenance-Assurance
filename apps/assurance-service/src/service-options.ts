import type { BootstrapOptions } from '@tscrm/service-kit';

/** How this service boots: used by main.ts and by the monolith (apps/monolith). */
export const SERVICE_OPTIONS: BootstrapOptions = {
  title: 'MEP Assurance Assurance Service',
  description: 'Maintenance requirements and procedures, recommendations, assurance records, inspections and verification.',
  // Evidence photos and documents arrive base64-encoded (max 10 MB each).
  bodyLimit: '15mb',
};
