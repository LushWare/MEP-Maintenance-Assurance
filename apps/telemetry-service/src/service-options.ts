import type { BootstrapOptions } from '@tscrm/service-kit';

/** How this service boots: used by main.ts and by the monolith (apps/monolith). */
export const SERVICE_OPTIONS: BootstrapOptions = {
  title: 'MEP Assurance Telemetry Service',
  description: 'Gateways, data points, sensor mappings, telemetry batch ingestion, quality and samples.',
  // A batch holds up to 5000 readings (telemetry-batch.schema.json).
  bodyLimit: '5mb',
};
