import { createHash } from 'crypto';
import { canonicalJson, validate } from '@tscrm/assurance-contracts';

/**
 * Sealing: once an assurance record reaches a final state its snapshot is validated
 * against assurance-record.schema.json, canonicalised and hashed. The hash is stored
 * with the record and chained into the audit log, so later tampering is detectable.
 */

export function sha256Hex(text: string | Buffer): string {
  return createHash('sha256').update(text).digest('hex');
}

export interface SealedRecord {
  snapshot: Record<string, unknown>;
  canonical: string;
  sha256: string;
}

export class InvalidAssuranceRecordError extends Error {
  constructor(readonly errors: string[]) {
    super(`Assurance record does not conform to hvactor.assurance.record/v1: ${errors.slice(0, 5).join('; ')}`);
  }
}

export function sealAssuranceRecord(snapshot: Record<string, unknown>): SealedRecord {
  const v = validate('assuranceRecord', snapshot);
  if (!v.valid) throw new InvalidAssuranceRecordError(v.errors);
  const canonical = canonicalJson(snapshot);
  return { snapshot, canonical, sha256: sha256Hex(canonical) };
}

export function verifySeal(snapshot: Record<string, unknown>, expectedSha256: string): boolean {
  return sha256Hex(canonicalJson(snapshot)) === expectedSha256;
}

/**
 * Hash-chained audit entry: entryHash = sha256(prevHash + canonical(entry)).
 * Mirrors assurance.audit_log (prev_hash, entry_hash). Any edit or deletion breaks the chain.
 */
export function chainAuditEntry(prevHash: string | null, entry: Record<string, unknown>): string {
  return sha256Hex(`${prevHash ?? 'GENESIS'}|${canonicalJson(entry)}`);
}

export function verifyAuditChain(entries: { entry: Record<string, unknown>; entryHash: string }[]): { valid: boolean; brokenAt: number | null } {
  let prev: string | null = null;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    if (chainAuditEntry(prev, e.entry) !== e.entryHash) return { valid: false, brokenAt: i };
    prev = e.entryHash;
  }
  return { valid: true, brokenAt: null };
}
