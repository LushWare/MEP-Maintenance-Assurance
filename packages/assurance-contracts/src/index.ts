import * as fs from 'fs';
import * as path from 'path';
import Ajv2020, { ErrorObject, ValidateFunction } from 'ajv/dist/2020';
import addFormats from 'ajv-formats';

export * from './types';
export * from './mqtt-topics';

/** Directory holding the JSON Schemas (works from src/ under ts-jest and from dist/ after build). */
export const SCHEMA_DIR = path.resolve(__dirname, '..', 'schemas');

export const SCHEMA_FILES = {
  common: 'common.schema.json',
  equipmentTemplate: 'equipment-template.schema.json',
  engineeringRule: 'engineering-rule.schema.json',
  maintenanceProcedure: 'maintenance-procedure.schema.json',
  maintenanceRequirement: 'maintenance-requirement.schema.json',
  knowledgeItem: 'knowledge-item.schema.json',
  telemetryBatch: 'telemetry-batch.schema.json',
  gatewayStatus: 'gateway-status.schema.json',
  telemetryAck: 'telemetry-ack.schema.json',
  domainEvent: 'domain-event.schema.json',
  assuranceRecord: 'assurance-record.schema.json',
  acceptanceCriteriaSet: 'acceptance-criteria-set.schema.json',
} as const;

export type SchemaName = Exclude<keyof typeof SCHEMA_FILES, 'common'>;

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

let ajv: Ajv2020 | null = null;
const compiled = new Map<SchemaName, ValidateFunction>();

function loadSchema(file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, file), 'utf8')) as Record<string, unknown>;
}

function getAjv(): Ajv2020 {
  if (ajv) return ajv;
  ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false, allowUnionTypes: true });
  addFormats(ajv);
  for (const file of Object.values(SCHEMA_FILES)) {
    ajv.addSchema(loadSchema(file));
  }
  return ajv;
}

function formatError(e: ErrorObject): string {
  const where = e.instancePath || '(root)';
  const extra = e.params && Object.keys(e.params).length ? ` ${JSON.stringify(e.params)}` : '';
  return `${where} ${e.message ?? 'invalid'}${extra}`;
}

export function getValidator(name: SchemaName): ValidateFunction {
  const existing = compiled.get(name);
  if (existing) return existing;
  const id = (loadSchema(SCHEMA_FILES[name]) as { $id: string }).$id;
  const fn = getAjv().getSchema(id);
  if (!fn) throw new Error(`Schema not registered: ${id}`);
  compiled.set(name, fn);
  return fn;
}

/** Validate a document against one of the contracts. Never throws for invalid data. */
export function validate(name: SchemaName, document: unknown): ValidationResult {
  const fn = getValidator(name);
  const valid = fn(document) as boolean;
  return { valid, errors: valid ? [] : (fn.errors ?? []).map(formatError) };
}

/**
 * Canonical JSON: object keys sorted at every level, no whitespace, undefined dropped.
 * (Not full RFC 8785: numbers use JavaScript's default serialisation.)
 * Used to hash sealed assurance records and evidence manifests. Matches the
 * canonicalJson used by partner-api/src/v1/actions/mep-canonical.ts.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

/** Significant digits kept by storableJson (see below). */
export const STORABLE_NUMBER_DIGITS = 15;

/**
 * A copy of a JSON value that is stored exactly as it is: every finite non-integer number is
 * rounded to 15 significant digits, Dates become ISO strings, undefined object members are
 * dropped. Use it on anything that is hashed and then written to a JSON column: the Prisma
 * query engine does not round-trip every 17-digit double exactly (measured in Phase 6: about
 * 4 in 10 full-precision values came back one unit in the last place off), so a hash over the
 * in-memory value would not match the stored one (defect DEF-002, ADR-099). 15 digits are
 * always parsed exactly. Integers, strings, booleans and null are unchanged.
 */
export function storableJson<T>(value: T): T {
  return storable(value) as T;
}

function storable(value: unknown): unknown {
  if (typeof value === 'number') {
    return Number.isFinite(value) && !Number.isInteger(value) ? Number(value.toPrecision(STORABLE_NUMBER_DIGITS)) : value;
  }
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((v) => (v === undefined ? null : storable(v)));
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) if (v !== undefined) out[k] = storable(v);
  return out;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== 'object') return value;
  const obj = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(obj)
      .sort()
      .filter((k) => obj[k] !== undefined)
      .map((k) => [k, sortKeys(obj[k])]),
  );
}
