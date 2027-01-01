import type { BootstrapOptions } from '@tscrm/service-kit';

/** How this service boots: used by main.ts and by the monolith (apps/monolith). */
export const SERVICE_OPTIONS: BootstrapOptions = {
  title: 'MEP Assurance Monitoring Service',
  description: 'Engineering rules, deterministic condition monitoring, anomalies and alerts.',
};
