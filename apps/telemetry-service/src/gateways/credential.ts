import { createHash } from 'node:crypto';

/** SHA-256 of a gateway credential. Kept in its own module so ingestion does not import GatewaysService (that closed an import cycle through the MQTT services). */
export const hashCredential = (credential: string): string => createHash('sha256').update(credential, 'utf8').digest('hex');
