import * as fs from 'fs';
import * as path from 'path';
import type { EngineeringRule, EquipmentTemplate, MaintenanceProcedure } from '@tscrm/assurance-contracts';
import type { ApprovedSetting, EngineeringContext, LimitSet, Sample } from '../src';

/**
 * TEST FIXTURES ONLY. Every numeric value below is an arbitrary number chosen to
 * exercise logic paths. None is an engineering limit, OEM value or recommendation,
 * and none may be copied into configuration.
 */

const CONTENT = path.resolve(__dirname, '..', '..', '..', 'content');
const readJson = <T>(rel: string): T => JSON.parse(fs.readFileSync(path.join(CONTENT, rel), 'utf8')) as T;

const rulesFrom = (rel: string): EngineeringRule[] => {
  const j = readJson<{ rules: EngineeringRule[] } | EngineeringRule[]>(rel);
  return Array.isArray(j) ? j : j.rules;
};

export const RULES: Record<string, EngineeringRule> = Object.fromEntries(
  [...rulesFrom('engineering-rules/ahu.rules.json'), ...rulesFrom('engineering-rules/chw-pump.rules.json')].map((r) => [r.ruleKey, r]),
);

export const PROCEDURES: Record<string, MaintenanceProcedure> = Object.fromEntries(
  fs.readdirSync(path.join(CONTENT, 'maintenance-procedures')).map((f) => {
    const p = readJson<MaintenanceProcedure>(`maintenance-procedures/${f}`);
    return [p.procedureKey, p];
  }),
);

export const TEMPLATES: Record<string, EquipmentTemplate> = Object.fromEntries(
  fs.readdirSync(path.join(CONTENT, 'equipment-templates')).map((f) => {
    const t = readJson<EquipmentTemplate>(`equipment-templates/${f}`);
    return [t.equipmentType, t];
  }),
);

export function rule(key: string): EngineeringRule {
  const r = RULES[key];
  if (!r) throw new Error(`rule ${key} not in content`);
  return r;
}

export function procedureFor(prefix: string): MaintenanceProcedure {
  const p = Object.values(PROCEDURES).find((x) => x.procedureKey.startsWith(prefix));
  if (!p) throw new Error(`procedure ${prefix} not in content`);
  return p;
}

let n = 0;
export function limit(parameterKey: string, unit: string, values: LimitSet['values'], extra: Partial<LimitSet> = {}): LimitSet {
  return { limitSetId: `ls-${++n}`, parameterKey, version: 1, status: 'APPROVED', unit, values, sourceReferenceKeys: ['TEST.FIXTURE'], ...extra };
}

export function setting(key: string, value: number | null, unit: string, extra: Partial<ApprovedSetting> = {}): ApprovedSetting {
  return { settingId: `st-${++n}`, key, version: 1, status: 'APPROVED', value, unit, sourceReferenceKeys: ['TEST.FIXTURE'], ...extra };
}

export function ctx(equipmentType: string, configuration: Record<string, string>, limitSets: LimitSet[], settings: ApprovedSetting[], extra: Partial<EngineeringContext> = {}): EngineeringContext {
  return { assetId: 'asset-test-1', equipmentType, configuration, limitSets, settings, ...extra };
}

export const NOW = '2026-12-01T12:00:00.000Z';

/** `count` samples ending at `end`, `stepSeconds` apart, value from fn(i) with i=0 the oldest. */
export function series(count: number, fn: (i: number) => number | boolean | null, opts: { end?: string; stepSeconds?: number; quality?: Sample['quality'] } = {}): Sample[] {
  const end = Date.parse(opts.end ?? NOW);
  const step = (opts.stepSeconds ?? 60) * 1000;
  return Array.from({ length: count }, (_, i) => ({
    measuredAt: new Date(end - (count - 1 - i) * step).toISOString(),
    value: fn(i),
    quality: opts.quality ?? 'GOOD',
  }));
}

export const minutesBefore = (iso: string, m: number): string => new Date(Date.parse(iso) - m * 60_000).toISOString();
export const daysBefore = (iso: string, d: number): string => new Date(Date.parse(iso) - d * 86_400_000).toISOString();
