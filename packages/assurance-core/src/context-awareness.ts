import type { ContextPriority, ContextPriorityPolicyDocument, OperationalImpact, Severity } from '@tscrm/assurance-contracts';
import { CONTEXT_PRIORITIES } from '@tscrm/assurance-contracts';
import { Occupancy, occupancyAt, ScheduleInput } from './schedule';
import { convertValue } from './units';

/**
 * Context Awareness Engine (Phase 5, Engine B). Pure functions that answer: which areas does a
 * piece of equipment affect (directly and through dependencies), are they in use now, what do
 * they require, and how should that change the priority of a condition. Every input value is
 * user-entered or approved; nothing here invents a requirement or a priority.
 *
 * Four priorities stay separate (ADR-090): technical severity (the anomaly), contextual priority
 * (this module), alert priority (severity adjusted by context) and work-order priority (the
 * recommendation). A CRITICAL condition is never lowered because an area is empty.
 */

// ---------------------------------------------------------------- graph

export interface AreaNode {
  areaId: string;
  code: string;
  name: string;
  areaType: string;
  criticality: string | null;
  /** Safety- or compliance-critical (cleanroom, pharmacy store, data hall, ...): never lowered. */
  complianceCritical: boolean;
  status?: string | null;
  schedules: ScheduleInput[];
}

export interface ServiceLink {
  assetId: string;
  areaId: string;
  serviceType: string;
  /** PRIMARY, BACKUP, SHARED, ... (declared by people). */
  role?: string | null;
  /** FULL or PARTIAL coverage of the area for this service. */
  coverage?: string | null;
  status?: string | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
}

export interface DependencyLink {
  upstreamAssetId: string;
  downstreamAssetId: string;
  dependencyType: string;
  status?: string | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
}

export interface AssetNode {
  assetId: string;
  assetTag: string;
  equipmentType: string;
  status: string;
  criticality: string | null;
}

export interface ContextGraph {
  assets: AssetNode[];
  areas: AreaNode[];
  services: ServiceLink[];
  dependencies: DependencyLink[];
}

const live = (l: { status?: string | null; effectiveFrom?: string | null; effectiveTo?: string | null }, at: string): boolean => {
  if (l.status && l.status !== 'ACTIVE') return false;
  const t = Date.parse(at);
  if (l.effectiveFrom && Date.parse(l.effectiveFrom) > t) return false;
  if (l.effectiveTo && Date.parse(l.effectiveTo) <= t) return false;
  return true;
};

/** Whether adding upstream -> downstream would close a loop (a dependency cycle is refused). */
export function wouldCreateCycle(deps: Pick<DependencyLink, 'upstreamAssetId' | 'downstreamAssetId'>[], upstream: string, downstream: string): boolean {
  if (upstream === downstream) return true;
  const next = new Map<string, string[]>();
  for (const d of deps) next.set(d.upstreamAssetId, [...(next.get(d.upstreamAssetId) ?? []), d.downstreamAssetId]);
  const seen = new Set<string>();
  const stack = [downstream];
  while (stack.length) {
    const a = stack.pop()!;
    if (a === upstream) return true;
    if (seen.has(a)) continue;
    seen.add(a);
    stack.push(...(next.get(a) ?? []));
  }
  return false;
}

export interface AffectedArea {
  area: AreaNode;
  /** DIRECT: the asset serves the area; INDIRECT: through a chain of dependencies. */
  relation: 'DIRECT' | 'INDIRECT';
  /** Asset tags from the asset to the one serving the area. */
  path: string[];
  serviceTypes: string[];
  /** Other live assets serving the same area with the same service: a declared alternative, not a judged one. */
  alternativeServers: string[];
}

/**
 * Areas affected by an asset: those it serves, and those served by any asset downstream of it.
 * Cycles in the data are tolerated (each asset visited once). Only live links count.
 */
export function affectedAreas(g: ContextGraph, assetId: string, at: string): AffectedArea[] {
  const tag = new Map(g.assets.map((a) => [a.assetId, a.assetTag]));
  const areas = new Map(g.areas.map((a) => [a.areaId, a]));
  const services = g.services.filter((s) => live(s, at));
  const deps = g.dependencies.filter((d) => live(d, at));
  // Everything that fails with this asset: an asset downstream of it is no alternative supply.
  const dependent = new Set([assetId, ...downstreamAssets(g, assetId, at).map((d) => d.asset.assetId)]);
  const out = new Map<string, AffectedArea>();
  const queue: { assetId: string; path: string[] }[] = [{ assetId, path: [tag.get(assetId) ?? assetId] }];
  const visited = new Set<string>();
  while (queue.length) {
    const { assetId: cur, path } = queue.shift()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const s of services.filter((x) => x.assetId === cur)) {
      const area = areas.get(s.areaId);
      if (!area) continue;
      const relation = cur === assetId ? 'DIRECT' : 'INDIRECT';
      const existing = out.get(area.areaId);
      // Breadth-first: the first (shortest, direct before indirect) path to an area is kept.
      if (existing) {
        if (existing.path.join('>') === path.join('>') && !existing.serviceTypes.includes(s.serviceType)) existing.serviceTypes.push(s.serviceType);
        continue;
      }
      const alternativeServers = services
        .filter((x) => x.areaId === area.areaId && x.serviceType === s.serviceType && !dependent.has(x.assetId))
        .filter((x) => g.assets.find((a) => a.assetId === x.assetId)?.status === 'ACTIVE')
        .map((x) => tag.get(x.assetId) ?? x.assetId);
      out.set(area.areaId, { area, relation, path, serviceTypes: [s.serviceType], alternativeServers: [...new Set(alternativeServers)] });
    }
    for (const d of deps.filter((x) => x.upstreamAssetId === cur)) queue.push({ assetId: d.downstreamAssetId, path: [...path, tag.get(d.downstreamAssetId) ?? d.downstreamAssetId] });
  }
  return [...out.values()].sort((a, b) => (a.relation === b.relation ? a.area.code.localeCompare(b.area.code) : a.relation === 'DIRECT' ? -1 : 1));
}

/** Assets downstream of an asset (that depend on it), with the path. */
export function downstreamAssets(g: ContextGraph, assetId: string, at: string): { asset: AssetNode; path: string[] }[] {
  const deps = g.dependencies.filter((d) => live(d, at));
  const byId = new Map(g.assets.map((a) => [a.assetId, a]));
  const out: { asset: AssetNode; path: string[] }[] = [];
  const seen = new Set([assetId]);
  const queue: { id: string; path: string[] }[] = [{ id: assetId, path: [byId.get(assetId)?.assetTag ?? assetId] }];
  while (queue.length) {
    const { id, path } = queue.shift()!;
    for (const d of deps.filter((x) => x.upstreamAssetId === id)) {
      if (seen.has(d.downstreamAssetId)) continue;
      seen.add(d.downstreamAssetId);
      const a = byId.get(d.downstreamAssetId);
      if (!a) continue;
      const p = [...path, a.assetTag];
      out.push({ asset: a, path: p });
      queue.push({ id: a.assetId, path: p });
    }
  }
  return out;
}

// ---------------------------------------------------------------- operational impact

const IMPACT_OF: Record<string, Exclude<OperationalImpact, 'UNKNOWN'>> = { LOW: 'LOW', MEDIUM: 'MODERATE', HIGH: 'HIGH', CRITICAL: 'SEVERE' };
const IMPACT_RANK: Record<OperationalImpact, number> = { NONE: 0, LOW: 1, MODERATE: 2, HIGH: 3, SEVERE: 4, UNKNOWN: -1 };

export interface AreaImpact {
  areaId: string;
  code: string;
  occupancy: Occupancy | null;
  /** In use now: OCCUPIED or SETBACK, or no schedule (unknown is treated as in use unless the policy says otherwise). */
  active: boolean;
  impact: OperationalImpact;
  reason: string;
}

export interface OperationalImpactAssessment {
  impact: OperationalImpact;
  areas: AreaImpact[];
  allInactive: boolean;
  complianceCritical: boolean;
  backupDeclared: boolean;
  reasons: string[];
}

/**
 * Operational impact of a condition on an asset: the highest impact over the affected areas, from
 * each area's approved criticality. Occupancy is reported beside it, never folded in silently.
 * An area without a criticality has UNKNOWN impact; no affected area gives NONE.
 */
export function operationalImpact(affected: AffectedArea[], at: string, opts: { unknownScheduleIsOperational?: boolean } = {}): OperationalImpactAssessment {
  const unknownActive = opts.unknownScheduleIsOperational !== false;
  const areas: AreaImpact[] = affected.map((a) => {
    const occ = occupancyAt(a.area.schedules, at);
    const active = occ === null ? unknownActive : occ === 'OCCUPIED' || occ === 'SETBACK';
    const impact: OperationalImpact = a.area.criticality ? IMPACT_OF[a.area.criticality] ?? 'UNKNOWN' : 'UNKNOWN';
    const via = a.relation === 'INDIRECT' ? ` via ${a.path.join(' → ')}` : '';
    return {
      areaId: a.area.areaId, code: a.area.code, occupancy: occ, active, impact,
      reason: `${a.area.code} (${a.area.areaType}${a.area.criticality ? `, criticality ${a.area.criticality}` : ', criticality not assessed'})${via}: ${occ ?? 'no schedule'}${occ === null ? (unknownActive ? ', treated as in use' : ', treated as not in use') : ''}`,
    };
  });
  if (!areas.length) return { impact: 'NONE', areas, allInactive: false, complianceCritical: false, backupDeclared: false, reasons: ['No served area is recorded for this asset or its dependants: no operational impact can be shown'] };
  const known = areas.filter((a) => a.impact !== 'UNKNOWN');
  const impact: OperationalImpact = known.length ? known.reduce((m, a) => (IMPACT_RANK[a.impact] > IMPACT_RANK[m] ? a.impact : m), 'NONE' as OperationalImpact) : 'UNKNOWN';
  const complianceCritical = affected.some((a) => a.area.complianceCritical);
  const backupDeclared = affected.length > 0 && affected.every((a) => a.alternativeServers.length > 0);
  const reasons = areas.map((a) => a.reason);
  if (known.length < areas.length) reasons.push(`${areas.length - known.length} affected area(s) without an assessed criticality`);
  if (complianceCritical) reasons.push('A safety- or compliance-critical area is affected');
  return { impact, areas, allInactive: areas.every((a) => !a.active), complianceCritical, backupDeclared, reasons };
}

// ---------------------------------------------------------------- contextual priority

const P = CONTEXT_PRIORITIES;
const idx = (p: ContextPriority) => P.indexOf(p);
const maxP = (a: ContextPriority, b: ContextPriority): ContextPriority => (idx(b) > idx(a) ? b : a);
const stepP = (p: ContextPriority, by: number): ContextPriority => P[Math.max(0, Math.min(P.length - 1, idx(p) + by))]!;

/** Baseline from technical severity alone, used when there is no approved policy or no context. */
export const SEVERITY_BASELINE: Record<Severity, ContextPriority> = { INFO: 'LOW', WARNING: 'MEDIUM', CRITICAL: 'HIGH' };

export interface ContextPriorityResult {
  priority: ContextPriority;
  baseline: ContextPriority;
  impact: OperationalImpact;
  policyApplied: boolean;
  reasons: string[];
}

/**
 * Contextual priority of a condition. Without an approved policy it is the severity baseline.
 * With one: the matrix cell for (severity, impact), then a raise without backup, a lowering when
 * every affected area is out of use, and the compliance minimum. Safeguards: a CRITICAL
 * condition is never below its baseline, and never lowered for an empty area; unknown impact
 * keeps the baseline; a compliance-critical area is never lowered.
 */
export function contextPriority(severity: Severity, imp: OperationalImpactAssessment, policy: ContextPriorityPolicyDocument | null): ContextPriorityResult {
  const baseline = SEVERITY_BASELINE[severity];
  const reasons = [`Technical severity ${severity}: baseline ${baseline}`];
  if (!policy) {
    reasons.push('No approved context priority policy: priority from technical severity only');
    return { priority: baseline, baseline, impact: imp.impact, policyApplied: false, reasons };
  }
  let p = baseline;
  if (imp.impact === 'UNKNOWN') reasons.push('Operational impact unknown (area criticality not assessed): baseline kept');
  else {
    const cell = policy.matrix?.[severity]?.[imp.impact];
    if (cell) { reasons.push(`Policy matrix ${severity} × impact ${imp.impact}: ${cell}`); p = cell; }
    else reasons.push(`Policy matrix has no cell for ${severity} × ${imp.impact}: baseline kept`);
  }
  if (policy.raiseWhenNoBackup && (imp.impact === 'HIGH' || imp.impact === 'SEVERE') && !imp.backupDeclared) {
    const n = stepP(p, 1);
    if (n !== p) reasons.push(`Impact ${imp.impact} and no declared alternative supply: raised ${p} → ${n}`);
    p = n;
  }
  if (policy.lowerWhenInactive && imp.allInactive && imp.areas.length) {
    if (severity === 'CRITICAL') reasons.push('Affected areas are not in use, but a CRITICAL condition is never lowered');
    else if (imp.complianceCritical) reasons.push('Affected areas are not in use, but a safety- or compliance-critical area is never lowered');
    else if (imp.impact === 'UNKNOWN') reasons.push('Affected areas are not in use, but their impact is unknown: not lowered');
    else { const n = stepP(p, -1); if (n !== p) reasons.push(`Every affected area is out of use now: lowered ${p} → ${n} (tenant policy)`); p = n; }
  }
  if (policy.complianceMinimum && imp.complianceCritical && idx(p) < idx(policy.complianceMinimum)) {
    reasons.push(`Compliance-critical area: raised ${p} → ${policy.complianceMinimum} (policy minimum)`);
    p = policy.complianceMinimum;
  }
  if (severity === 'CRITICAL' && idx(p) < idx(baseline)) {
    reasons.push(`A CRITICAL condition is never below ${baseline}: ${p} → ${baseline}`);
    p = baseline;
  }
  return { priority: p, baseline, impact: imp.impact, policyApplied: true, reasons };
}

/** The maintenance-priority floor a contextual priority implies (the recommendation scale has 5 levels). */
export function maintenanceFloor(p: ContextPriority): 'ROUTINE' | 'LOW' | 'MEDIUM' | 'HIGH' | 'EMERGENCY' {
  return p === 'CRITICAL' ? 'HIGH' : p;
}

export function checkContextPriorityPolicy(doc: unknown): string[] {
  const errors: string[] = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['policy must be an object'];
  const d = doc as Record<string, unknown>;
  for (const k of Object.keys(d)) if (!['matrix', 'raiseWhenNoBackup', 'lowerWhenInactive', 'complianceMinimum', 'unknownScheduleIsOperational'].includes(k)) errors.push(`unknown field ${k}`);
  if (d.matrix !== undefined) {
    if (!d.matrix || typeof d.matrix !== 'object') errors.push('matrix must be an object');
    else for (const [sev, row] of Object.entries(d.matrix as Record<string, unknown>)) {
      if (!['INFO', 'WARNING', 'CRITICAL'].includes(sev)) { errors.push(`matrix.${sev} is not a severity`); continue; }
      if (!row || typeof row !== 'object') { errors.push(`matrix.${sev} must be an object`); continue; }
      for (const [imp, pr] of Object.entries(row as Record<string, unknown>)) {
        if (!['NONE', 'LOW', 'MODERATE', 'HIGH', 'SEVERE'].includes(imp)) errors.push(`matrix.${sev}.${imp} is not an impact level`);
        if (!(P as readonly string[]).includes(pr as string)) errors.push(`matrix.${sev}.${imp} must be one of ${P.join(', ')}`);
        else if (sev === 'CRITICAL' && idx(pr as ContextPriority) < idx('HIGH')) errors.push(`matrix.CRITICAL.${imp}: a CRITICAL condition cannot be below HIGH`);
      }
    }
  }
  for (const f of ['raiseWhenNoBackup', 'lowerWhenInactive', 'unknownScheduleIsOperational']) if (d[f] !== undefined && typeof d[f] !== 'boolean') errors.push(`${f} must be true or false`);
  if (d.complianceMinimum !== undefined && !(P as readonly string[]).includes(d.complianceMinimum as string)) errors.push(`complianceMinimum must be one of ${P.join(', ')}`);
  return errors;
}

// ---------------------------------------------------------------- environmental requirements

export interface EnvironmentalRequirementView {
  id: string;
  areaId: string;
  parameterKey: string;
  unit: string;
  minValue: number | null;
  maxValue: number | null;
  targetValue: number | null;
  tolerance: number | null;
  occupancyState: Occupancy | null;
  version: number;
  status: string;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
}

export function checkEnvironmentalRequirement(r: Pick<EnvironmentalRequirementView, 'minValue' | 'maxValue' | 'targetValue' | 'tolerance' | 'unit' | 'parameterKey'> & { sourceReferenceIds?: string[]; rationale?: string | null }): string[] {
  const e: string[] = [];
  if (!r.parameterKey?.trim()) e.push('parameterKey is required');
  if (!r.unit?.trim()) e.push('unit is required');
  if (r.minValue === null && r.maxValue === null && r.targetValue === null) e.push('give at least a minimum, a maximum or a target');
  if (r.minValue !== null && r.maxValue !== null && r.minValue > r.maxValue) e.push('minimum is above maximum');
  if (r.tolerance !== null && (r.targetValue === null || r.tolerance < 0)) e.push('a tolerance needs a target and must not be negative');
  if (r.targetValue !== null && ((r.minValue !== null && r.targetValue < r.minValue) || (r.maxValue !== null && r.targetValue > r.maxValue))) e.push('target lies outside the minimum/maximum');
  if (!r.sourceReferenceIds?.length) e.push('an environmental requirement needs at least one source reference (client specification, standard, regulation, product data); values are never assumed');
  return e;
}

/** The approved requirement version in force for a parameter in an occupancy state (state-specific wins). */
export function requirementInForce(reqs: EnvironmentalRequirementView[], parameterKey: string, occupancy: Occupancy | null, at: string): EnvironmentalRequirementView | null {
  const ok = reqs.filter((r) => r.parameterKey === parameterKey && r.status === 'APPROVED' && live({ effectiveFrom: r.effectiveFrom, effectiveTo: r.effectiveTo }, at));
  const pick = (xs: EnvironmentalRequirementView[]) => xs.sort((a, b) => b.version - a.version)[0] ?? null;
  return pick(ok.filter((r) => occupancy && r.occupancyState === occupancy)) ?? pick(ok.filter((r) => r.occupancyState === null));
}

export type ComplianceResult = 'MET' | 'NOT_MET' | 'NOT_EVALUABLE' | 'NO_REQUIREMENT';

export interface AreaComplianceCheck {
  parameterKey: string;
  result: ComplianceResult;
  value: number | null;
  unit: string | null;
  requirementId: string | null;
  requirementVersion: number | null;
  explanation: string;
}

/** One area reading against the approved requirement in force. Units are converted, never assumed. */
export function areaCompliance(req: EnvironmentalRequirementView | null, reading: { parameterKey: string; value: number; unit: string; quality?: string | null } | null): AreaComplianceCheck {
  const base = { parameterKey: req?.parameterKey ?? reading?.parameterKey ?? '', requirementId: req?.id ?? null, requirementVersion: req?.version ?? null };
  if (!req) return { ...base, result: 'NO_REQUIREMENT', value: reading?.value ?? null, unit: reading?.unit ?? null, explanation: 'No approved environmental requirement for this parameter: not evaluated' };
  if (!reading) return { ...base, result: 'NOT_EVALUABLE', value: null, unit: null, explanation: `No reading of ${req.parameterKey}` };
  if (reading.quality && reading.quality !== 'GOOD') return { ...base, result: 'NOT_EVALUABLE', value: reading.value, unit: reading.unit, explanation: `Reading quality ${reading.quality}: not used` };
  const v = convertValue(reading.value, reading.unit, req.unit);
  if (!v.ok) return { ...base, result: 'NOT_EVALUABLE', value: reading.value, unit: reading.unit, explanation: `Reading unit ${reading.unit} vs requirement ${req.unit}: ${v.reason}` };
  const x = v.value;
  const fails: string[] = [];
  if (req.minValue !== null && x < req.minValue) fails.push(`below minimum ${req.minValue} ${req.unit}`);
  if (req.maxValue !== null && x > req.maxValue) fails.push(`above maximum ${req.maxValue} ${req.unit}`);
  if (req.targetValue !== null && req.tolerance !== null && Math.abs(x - req.targetValue) > req.tolerance) fails.push(`outside target ${req.targetValue} ± ${req.tolerance} ${req.unit}`);
  const shown = `${+x.toFixed(4)} ${req.unit}${v.converted ? ` (from ${reading.value} ${reading.unit})` : ''}`;
  return fails.length
    ? { ...base, result: 'NOT_MET', value: x, unit: req.unit, explanation: `${req.parameterKey} ${shown}: ${fails.join('; ')} (requirement v${req.version})` }
    : { ...base, result: 'MET', value: x, unit: req.unit, explanation: `${req.parameterKey} ${shown}: within requirement v${req.version}` };
}

/**
 * Equipment outcome and area condition are separate facts (brief scenario 7). Equipment can be
 * restored while the area it serves is still not within its requirement; that is reported as such,
 * and never changes the equipment classification.
 */
export function areaRestoration(equipment: string, checks: AreaComplianceCheck[]): { status: 'AREA_RESTORED' | 'AREA_NOT_RESTORED' | 'AREA_NOT_EVALUATED'; explanation: string } {
  const notMet = checks.filter((c) => c.result === 'NOT_MET');
  if (notMet.length) {
    return { status: 'AREA_NOT_RESTORED', explanation: `Equipment outcome ${equipment}; served area condition not restored: ${notMet.map((c) => c.explanation).join('; ')}` };
  }
  const evaluated = checks.filter((c) => c.result === 'MET');
  if (!evaluated.length) return { status: 'AREA_NOT_EVALUATED', explanation: `Equipment outcome ${equipment}; area condition not evaluated (${checks.length ? checks.map((c) => c.explanation).join('; ') : 'no approved requirement or reading'})` };
  return { status: 'AREA_RESTORED', explanation: `Equipment outcome ${equipment}; served area within its requirements (${evaluated.length} parameter(s))` };
}
