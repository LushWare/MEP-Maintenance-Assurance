import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  canonicalJson,
  validate,
  type EngineeringRule,
  type EquipmentTemplate,
  type KnowledgeItemDoc,
  type MaintenanceProcedure,
  type MaintenanceRequirement,
  type SchemaName,
} from '@tscrm/assurance-contracts';
import { createHash } from 'node:crypto';

/**
 * Versioned engineering content shipped with the platform (content/ in this repo). Each domain
 * service syncs the part it owns into its tables as platform catalogue rows (company_id NULL,
 * status as written in the file, never promoted to APPROVED by code).
 */
export interface ContentCatalogue {
  templates: EquipmentTemplate[];
  rules: EngineeringRule[];
  procedures: MaintenanceProcedure[];
  requirements: MaintenanceRequirement[];
  knowledge: KnowledgeItemDoc[];
}

export class ContentError extends Error {}

function readJson(file: string): unknown {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
}

function listJson(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(dir, f));
}

function arrayOf<T>(doc: unknown, key: string): T[] {
  if (Array.isArray(doc)) return doc as T[];
  const inner = (doc as Record<string, unknown> | null)?.[key];
  return Array.isArray(inner) ? (inner as T[]) : [doc as T];
}

function checked<T>(schema: SchemaName, file: string, doc: T): T {
  const r = validate(schema, doc);
  if (!r.valid) throw new ContentError(`${file} is not a valid ${schema}: ${r.errors.slice(0, 5).join('; ')}`);
  return doc;
}

export function loadContent(contentDir: string): ContentCatalogue {
  const c: ContentCatalogue = { templates: [], rules: [], procedures: [], requirements: [], knowledge: [] };
  for (const f of listJson(path.join(contentDir, 'equipment-templates'))) c.templates.push(checked('equipmentTemplate', f, readJson(f) as EquipmentTemplate));
  for (const f of listJson(path.join(contentDir, 'engineering-rules')))
    for (const r of arrayOf<EngineeringRule>(readJson(f), 'rules')) c.rules.push(checked('engineeringRule', f, r));
  for (const f of listJson(path.join(contentDir, 'maintenance-procedures'))) c.procedures.push(checked('maintenanceProcedure', f, readJson(f) as MaintenanceProcedure));
  for (const f of listJson(path.join(contentDir, 'maintenance-requirements')))
    for (const r of arrayOf<MaintenanceRequirement>(readJson(f), 'requirements')) c.requirements.push(checked('maintenanceRequirement', f, r));
  for (const f of listJson(path.join(contentDir, 'knowledge')))
    for (const k of arrayOf<KnowledgeItemDoc>(readJson(f), 'items')) c.knowledge.push(checked('knowledgeItem', f, k));
  return c;
}

/** SHA-256 of the canonical JSON of a content document: stored as document_sha256 and cited by every decision. */
export function documentSha256(doc: unknown): string {
  return createHash('sha256').update(canonicalJson(doc)).digest('hex');
}
