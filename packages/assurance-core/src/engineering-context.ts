import type { ApprovalStatus, BaselineKind, BaselineStatistic, ConfigurationCondition, LimitLevel } from '@tscrm/assurance-contracts';

/**
 * The approved engineering configuration of ONE asset, as loaded by the service
 * layer from assurance.parameter_limit_sets / assurance.asset_settings /
 * assurance.asset_specifications. Everything the engine decides is resolved
 * through this object, so every decision can cite the exact version it used.
 */
export interface LimitSet {
  limitSetId: string;
  parameterKey: string;
  version: number;
  status: ApprovalStatus;
  unit: string;
  operatingMode?: string | null;
  validFrom?: string | null;
  validTo?: string | null;
  values: Partial<Record<LimitLevel, number | null>>;
  sourceReferenceKeys: string[];
}

export interface ApprovedSetting {
  settingId: string;
  key: string;
  version: number;
  status: ApprovalStatus;
  value: number | null;
  unit: string;
  sourceReferenceKeys: string[];
}

export interface SpecificationValue {
  key: string;
  value: string | number | boolean | null;
  unit?: string | null;
  verified: boolean;
  sourceReferenceKey?: string | null;
}

/**
 * A baseline: statistics of one parameter calculated from the asset's own telemetry over a period
 * an engineer chose, approved by a second engineer before use (equipment_baselines, Phase 4).
 */
export interface BaselineInfo {
  baselineId: string;
  parameterKey: string;
  version: number;
  status: ApprovalStatus;
  kind: BaselineKind;
  unit: string | null;
  /** null = calculated over running periods without a mode restriction. */
  operatingMode?: string | null;
  periodFrom: string;
  periodTo: string;
  statistics: Partial<Record<BaselineStatistic, number | null>> & { sampleCount: number };
}

export interface ResolvedBaseline {
  value: number;
  unit: string | null;
  baselineId: string;
  version: number;
  statistic: BaselineStatistic;
  parameterKey: string;
  sampleCount: number;
}

export interface EngineeringContext {
  assetId: string;
  /** The tag on the unit's label (SCAN steps check a scanned code against it). */
  assetTag?: string | null;
  equipmentType: string;
  configuration: Record<string, string>;
  limitSets: LimitSet[];
  settings: ApprovedSetting[];
  specifications?: SpecificationValue[];
  /** Context attributes for context-dependent rules, e.g. { 'area.criticality': 'HIGH' }. */
  contextAttributes?: Record<string, string>;
  criticality?: string | null;
  /** Baselines of the asset (monitoring-service adds them; asset-service does not own them). */
  baselines?: BaselineInfo[];
}

export type Resolution<T> =
  | ({ ok: true } & T)
  | { ok: false; reason: 'UNCONFIGURED' | 'NOT_APPROVED' | 'LEVEL_NOT_SET' | 'NOT_VALID_AT_TIME'; detail: string };

export interface ResolvedLimit {
  value: number;
  unit: string;
  limitSetId: string;
  version: number;
  level: LimitLevel;
  parameterKey: string;
}

export interface ResolvedSetting {
  value: number;
  unit: string;
  settingId: string;
  version: number;
  key: string;
}

function validAt(from: string | null | undefined, to: string | null | undefined, at: string): boolean {
  const t = Date.parse(at);
  if (from && Date.parse(from) > t) return false;
  if (to && Date.parse(to) <= t) return false;
  return true;
}

/**
 * Resolve one approved limit. Never falls back to a default: an unconfigured or
 * unapproved limit is reported as such and the caller must treat the decision
 * as NOT_EVALUABLE.
 */
export function resolveLimit(
  ctx: EngineeringContext,
  parameterKey: string,
  level: LimitLevel,
  at: string,
  operatingMode?: string | null,
): Resolution<ResolvedLimit> {
  const candidates = ctx.limitSets.filter((l) => l.parameterKey === parameterKey);
  if (candidates.length === 0) {
    return { ok: false, reason: 'UNCONFIGURED', detail: `No limit set configured for ${parameterKey}` };
  }
  const approved = candidates.filter((l) => l.status === 'APPROVED');
  if (approved.length === 0) {
    return { ok: false, reason: 'NOT_APPROVED', detail: `Limit set for ${parameterKey} exists but is not APPROVED` };
  }
  const valid = approved.filter((l) => validAt(l.validFrom, l.validTo, at));
  if (valid.length === 0) {
    return { ok: false, reason: 'NOT_VALID_AT_TIME', detail: `No approved limit set for ${parameterKey} valid at ${at}` };
  }
  // Mode-specific set wins over the general (mode-less) set; then highest version.
  const pick =
    valid.filter((l) => operatingMode && l.operatingMode === operatingMode).sort((a, b) => b.version - a.version)[0] ??
    valid.filter((l) => !l.operatingMode).sort((a, b) => b.version - a.version)[0];
  if (!pick) {
    return { ok: false, reason: 'UNCONFIGURED', detail: `No approved limit set for ${parameterKey} applies to mode ${operatingMode ?? '(none)'}` };
  }
  const value = pick.values[level];
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return { ok: false, reason: 'LEVEL_NOT_SET', detail: `Approved limit set v${pick.version} for ${parameterKey} has no ${level} value` };
  }
  return { ok: true, value, unit: pick.unit, limitSetId: pick.limitSetId, version: pick.version, level, parameterKey };
}

export function resolveSetting(ctx: EngineeringContext, key: string): Resolution<ResolvedSetting> {
  const candidates = ctx.settings.filter((s) => s.key === key);
  if (candidates.length === 0) return { ok: false, reason: 'UNCONFIGURED', detail: `Setting ${key} is not configured` };
  const approved = candidates.filter((s) => s.status === 'APPROVED').sort((a, b) => b.version - a.version)[0];
  if (!approved) return { ok: false, reason: 'NOT_APPROVED', detail: `Setting ${key} exists but is not APPROVED` };
  if (approved.value === null || !Number.isFinite(approved.value)) {
    return { ok: false, reason: 'LEVEL_NOT_SET', detail: `Setting ${key} has no value` };
  }
  return { ok: true, value: approved.value, unit: approved.unit, settingId: approved.settingId, version: approved.version, key };
}

export function configurationMatches(configuration: Record<string, string>, condition?: ConfigurationCondition): boolean {
  if (!condition) return true;
  const v = configuration[condition.option];
  return v !== undefined && condition.in.includes(v);
}

/**
 * Resolve one statistic of the asset's APPROVED baseline. Like limits, a baseline for the current
 * operating mode wins over one without a mode; the highest approved version is used. Never falls back
 * to a draft or to another parameter's baseline.
 */
export function resolveBaseline(
  ctx: EngineeringContext,
  parameterKey: string,
  statistic: BaselineStatistic,
  operatingMode?: string | null,
): Resolution<ResolvedBaseline> {
  const candidates = (ctx.baselines ?? []).filter((b) => b.parameterKey === parameterKey);
  if (candidates.length === 0) return { ok: false, reason: 'UNCONFIGURED', detail: `No baseline for ${parameterKey}` };
  const approved = candidates.filter((b) => b.status === 'APPROVED');
  if (approved.length === 0) return { ok: false, reason: 'NOT_APPROVED', detail: `Baseline for ${parameterKey} exists but is not APPROVED` };
  const pick =
    approved.filter((b) => operatingMode && b.operatingMode === operatingMode).sort((a, b) => b.version - a.version)[0] ??
    approved.filter((b) => !b.operatingMode).sort((a, b) => b.version - a.version)[0];
  if (!pick) return { ok: false, reason: 'UNCONFIGURED', detail: `No approved baseline for ${parameterKey} applies to mode ${operatingMode ?? '(none)'}` };
  const value = pick.statistics[statistic];
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return { ok: false, reason: 'LEVEL_NOT_SET', detail: `Approved baseline v${pick.version} for ${parameterKey} has no ${statistic}` };
  }
  return { ok: true, value, unit: pick.unit, baselineId: pick.baselineId, version: pick.version, statistic, parameterKey, sampleCount: pick.statistics.sampleCount };
}
