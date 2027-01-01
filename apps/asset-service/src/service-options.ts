import type { BootstrapOptions } from '@tscrm/service-kit';

/** How this service boots: used by main.ts and by the monolith (apps/monolith). */
export const SERVICE_OPTIONS: BootstrapOptions = {
  title: 'MEP Assurance Asset Service',
  description: 'Facilities, assets from equipment templates, specifications, limits and settings with engineering approval; engineering knowledge and documents.',
  // Engineering documents arrive as base64 JSON (20 MB file limit, about 27 MB encoded).
  bodyLimit: '28mb',
};
