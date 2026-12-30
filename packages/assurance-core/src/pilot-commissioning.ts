import { canonicalJson } from '@tscrm/assurance-contracts';
import { sha256Hex } from './records';

/**
 * Engineering commissioning checklist for a pilot (Phase 6, ADR-096). Computed, never ticked by
 * hand: every item is read from a readiness source that already exists (asset detail,
 * engineering context, detection readiness, sensor commissioning, procedure readiness, context,
 * tenant policies). A source that could not be read is UNAVAILABLE, and that blocks: what cannot
 * be checked is not ready. The checklist is hashed; an approval is bound to that hash, and
 * activation recomputes it, so a configuration change after sign-off is caught.
 *
 * Blocking items are what the MVP cannot run safely without: the asset in the pilot facility,
 * at least one rule ready on approved limits, every mapped sensor commissioned, at least one
 * procedure issuable, monitoring enabled, and the asset linked to an area it serves. Unapproved
 * limits are a WARNING, not a block: those rules simply do not run, which is the brief's
 * "keep it unconfigured and flag it for engineering review".
 */

export type ChecklistStatus = 'PASS' | 'GAP' | 'WARNING' | 'UNAVAILABLE';

export interface ChecklistItem {
  key: string;
  scope: 'ASSET' | 'TENANT';
  assetId: string | null;
  label: string;
  status: ChecklistStatus;
  blocking: boolean;
  detail: string;
  gaps: string[];
}

export interface PilotAssetFacts {
  assetId: string;
  assetTag: string | null;
  equipmentType: string | null;
  facilityId: string | null;
  status: string | null;
  monitoringEnabled: boolean | null;
  criticality: string | null;
  specifications: { key: string; label: string; value: unknown; verified: boolean }[] | null;
  parameters: { key: string; limitsPolicy: string; limitStatus: string }[] | null;
  detection: null | { ready: number; rules: { ruleKey: string; status: string; approved: boolean }[]; engineering: { kind: string; key: string; rules: string[] }[] };
  sensors: null | { points: { dataPointId: string; externalRef: string; parameterKey: string | null; status: string }[] };
  procedures: null | { requirementKey: string; requirementStatus: string; procedureKey: string; procedureStatus: string | null; issuable: boolean; gaps: string[] }[];
  context: null | { areasServed: { areaId: string; code: string | null; criticality: string | null; live: boolean }[]; schedules: number };
  /** Why a source could not be read, by source key. */
  unavailable?: Record<string, string>;
}

export interface PilotTenantFacts {
  reviewPolicyApproved: boolean | null;
  fsmEnabled: boolean | null;
  postMaintenancePolicyApproved: boolean | null;
  contextPriorityPolicyApproved: boolean | null;
}

export interface PilotChecklist {
  items: ChecklistItem[];
  blockingGaps: number;
  warnings: number;
  sha256: string;
}

export function assessPilotCommissioning(pilot: { facilityId: string; assetIds: string[] }, assets: PilotAssetFacts[], tenant: PilotTenantFacts): PilotChecklist {
  const items: ChecklistItem[] = [];
  const add = (i: Omit<ChecklistItem, 'gaps'> & { gaps?: string[] }) => items.push({ ...i, gaps: i.gaps ?? [] });

  if (pilot.assetIds.length === 0) add({ key: 'SCOPE', scope: 'TENANT', assetId: null, label: 'Pilot scope', status: 'GAP', blocking: true, detail: 'no assets in the pilot' });

  for (const a of [...assets].sort((x, y) => x.assetId.localeCompare(y.assetId))) {
    const id = a.assetId;
    const na = (key: string, label: string, src: string) => add({ key, scope: 'ASSET', assetId: id, label, status: 'UNAVAILABLE', blocking: true, detail: `could not be read: ${a.unavailable?.[src] ?? 'source unavailable'}` });

    // Registration
    if (a.status === null) na('REGISTERED', 'Equipment registered', 'asset');
    else {
      const gaps: string[] = [];
      if (a.facilityId !== pilot.facilityId) gaps.push(`asset is in facility ${a.facilityId}, not the pilot facility`);
      if (a.status !== 'ACTIVE') gaps.push(`asset status is ${a.status}`);
      add({ key: 'REGISTERED', scope: 'ASSET', assetId: id, label: 'Equipment registered in the pilot facility', status: gaps.length ? 'GAP' : 'PASS', blocking: true, detail: gaps.length ? gaps.join('; ') : `${a.assetTag ?? id} (${a.equipmentType ?? 'unknown type'})`, gaps });
    }

    // Specifications (traceable values; missing ones are listed for the engineer, not invented)
    if (!a.specifications) na('SPECIFICATIONS', 'Equipment specifications', 'asset');
    else {
      const missing = a.specifications.filter((s) => s.value === null || s.value === undefined).map((s) => `${s.label} (${s.key}): not entered`);
      const unverified = a.specifications.filter((s) => s.value !== null && s.value !== undefined && !s.verified).map((s) => `${s.label} (${s.key}): entered, not verified against a source`);
      const gaps = [...missing, ...unverified];
      add({ key: 'SPECIFICATIONS', scope: 'ASSET', assetId: id, label: 'Equipment specifications from OEM or design documents', status: gaps.length ? 'WARNING' : 'PASS', blocking: false, detail: `${a.specifications.length - gaps.length} of ${a.specifications.length} entered and verified`, gaps });
    }

    // Engineering limits
    if (!a.parameters) na('ENGINEERING_LIMITS', 'Engineering limits', 'asset');
    else {
      const needed = a.parameters.filter((p) => p.limitStatus !== 'NOT_REQUIRED');
      const open = needed.filter((p) => p.limitStatus !== 'APPROVED').map((p) => `${p.key}: ${p.limitStatus === 'IN_REVIEW' ? 'awaiting approval' : 'unconfigured, flagged for engineering review'}`);
      add({ key: 'ENGINEERING_LIMITS', scope: 'ASSET', assetId: id, label: 'Engineering limits approved with a traceable source', status: open.length ? 'WARNING' : 'PASS', blocking: false, detail: `${needed.length - open.length} of ${needed.length} parameter limit set(s) approved; rules on the others do not run`, gaps: open });
    }

    // Detection
    if (!a.detection) na('DETECTION', 'Condition detection ready', 'detection');
    else {
      const notReady = a.detection.rules.filter((r) => r.status !== 'READY' && r.status !== 'NOT_APPLICABLE').map((r) => `${r.ruleKey}: ${r.status}`);
      add({
        key: 'DETECTION', scope: 'ASSET', assetId: id, label: 'At least one approved rule ready on approved values',
        status: a.detection.ready === 0 ? 'GAP' : notReady.length ? 'WARNING' : 'PASS', blocking: a.detection.ready === 0,
        detail: `${a.detection.ready} rule(s) ready, ${notReady.length} not ready`,
        gaps: [...notReady, ...a.detection.engineering.map((e) => `${e.kind} ${e.key} needed by ${e.rules.join(', ')}`)],
      });
    }

    // Sensors
    if (!a.sensors) na('SENSORS_COMMISSIONED', 'Sensors commissioned', 'sensors');
    else {
      const pts = a.sensors.points;
      const open = pts.filter((p) => p.status !== 'COMMISSIONED').map((p) => `${p.externalRef}${p.parameterKey ? ` (${p.parameterKey})` : ''}: ${p.status}`);
      add({ key: 'SENSORS_COMMISSIONED', scope: 'ASSET', assetId: id, label: 'Every mapped sensor commissioned and verified', status: pts.length === 0 || open.length ? 'GAP' : 'PASS', blocking: true, detail: pts.length === 0 ? 'no sensor mapped to the asset' : `${pts.length - open.length} of ${pts.length} commissioned`, gaps: open });
    }

    // Procedures
    if (!a.procedures) na('PROCEDURES', 'Maintenance procedures issuable', 'procedures');
    else {
      const ok = a.procedures.filter((p) => p.issuable);
      const gaps = a.procedures.filter((p) => !p.issuable).map((p) => `${p.procedureKey} (requirement ${p.requirementKey}, ${p.requirementStatus}): ${p.gaps.slice(0, 5).join('; ') || 'not issuable'}`);
      add({ key: 'PROCEDURES', scope: 'ASSET', assetId: id, label: 'At least one approved procedure issuable for the asset', status: ok.length === 0 ? 'GAP' : gaps.length ? 'WARNING' : 'PASS', blocking: ok.length === 0, detail: `${ok.length} of ${a.procedures.length} procedure(s) issuable`, gaps });
    }

    // Monitoring
    if (a.monitoringEnabled === null) na('MONITORING_ENABLED', 'Condition monitoring enabled', 'asset');
    else add({ key: 'MONITORING_ENABLED', scope: 'ASSET', assetId: id, label: 'Condition monitoring enabled', status: a.monitoringEnabled ? 'PASS' : 'GAP', blocking: true, detail: a.monitoringEnabled ? 'enabled' : 'monitoring is off for this asset' });

    // Context
    if (!a.context) na('CONTEXT', 'Facility context', 'context');
    else {
      const live = a.context.areasServed.filter((s) => s.live);
      add({ key: 'AREAS_SERVED', scope: 'ASSET', assetId: id, label: 'Equipment linked to the areas it serves', status: live.length ? 'PASS' : 'GAP', blocking: true, detail: live.length ? live.map((s) => `${s.code ?? s.areaId}${s.criticality ? ` (${s.criticality})` : ''}`).join(', ') : 'serves no area', gaps: live.length ? [] : ['link the asset to the areas it serves'] });
      const ctxGaps: string[] = [];
      if (!a.criticality) ctxGaps.push('equipment criticality not set');
      if (live.length && live.every((s) => !s.criticality)) ctxGaps.push('no served area has a criticality');
      if (a.context.schedules === 0) ctxGaps.push('no operating schedule applies (equipment or served areas)');
      add({ key: 'CONTEXT_PROFILE', scope: 'ASSET', assetId: id, label: 'Criticality and operating schedules', status: ctxGaps.length ? 'WARNING' : 'PASS', blocking: false, detail: ctxGaps.length ? `${ctxGaps.length} gap(s)` : `criticality ${a.criticality}, ${a.context.schedules} schedule(s)`, gaps: ctxGaps });
    }
  }

  const pol = (key: string, label: string, v: boolean | null, okTxt: string, gapTxt: string) =>
    add({ key, scope: 'TENANT', assetId: null, label, status: v === null ? 'UNAVAILABLE' : v ? 'PASS' : 'WARNING', blocking: false, detail: v === null ? 'could not be read' : v ? okTxt : gapTxt });
  pol('REVIEW_POLICY', 'Outcome review policy approved', tenant.reviewPolicyApproved, 'approved', 'none approved: every outcome needs human approval (conservative default)');
  pol('POST_MAINTENANCE_POLICY', 'Post-maintenance observation policy approved', tenant.postMaintenancePolicyApproved, 'approved', 'none approved: recovery after maintenance is not observed automatically');
  pol('CONTEXT_PRIORITY_POLICY', 'Context priority policy approved', tenant.contextPriorityPolicyApproved, 'approved', 'none approved: context never changes alert priority');
  pol('FSM', 'FSM integration enabled', tenant.fsmEnabled, 'enabled', 'not enabled: work orders are linked by hand');

  const blockingGaps = items.filter((i) => i.blocking && i.status !== 'PASS').length;
  const warnings = items.filter((i) => i.status === 'WARNING').length;
  return { items, blockingGaps, warnings, sha256: sha256Hex(canonicalJson({ pilot: { facilityId: pilot.facilityId, assetIds: [...pilot.assetIds].sort() }, items })) };
}
