import { existsSync } from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';

// One .env for the whole repo: load the root file for local development (Cloud Run sets real env vars).
const rootEnv = path.resolve(process.cwd(), '..', '..', '.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const config: NextConfig = {
  poweredByHeader: false,
  // The browser never calls the services directly: pages and server actions call the API gateway
  // server-side with the user's Supabase access token (backend-for-frontend).
  experimental: {
    // Files are uploaded through server actions: inspection evidence (the assurance service
    // accepts up to 10 MB) and engineering documents (the asset service accepts up to 20 MB).
    serverActions: { bodySizeLimit: '21mb' },
  },
};

export default config;
