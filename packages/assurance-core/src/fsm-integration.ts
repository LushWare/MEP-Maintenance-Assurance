/**
 * FSM integration logic (Phase 4 Milestone 5), pure and deterministic.
 *
 * The FSM is the system of record for work orders, assignment and scheduling. This module only
 * decides when a work order is asked for, which existing one already covers a condition, what a
 * synchronised FSM change means for assurance, and what the job says. It never invents an FSM
 * status: the FSM's own values are used unchanged (FSM_JOB_STATUSES).
 */
import {
  FSM_JOB_STATUSES,
  RECOMMENDATION_OUTCOMES,
  WORK_ORDER_WORKFLOWS,
  type FsmIntegrationSettingsDocument,
  type FsmJobPriority,
  type FsmJobStatus,
  type MaintenancePriority,
  type RecommendationOutcome,
  type WorkOrderRequestStatus,
  type WorkOrderWorkflow,
} from '@tscrm/assurance-contracts';

// ---------------------------------------------------------------- priority

const TO_FSM: Record<MaintenancePriority, FsmJobPriority> = {
  ROUTINE: 'LOW',
  LOW: 'LOW',
  MEDIUM: 'NORMAL',
  HIGH: 'HIGH',
  EMERGENCY: 'EMERGENCY',
};
const FSM_RANK: Record<FsmJobPriority, number> = { LOW: 0, NORMAL: 1, HIGH: 2, EMERGENCY: 3 };

/** The FSM job priority for a maintenance priority. The FSM has four levels; ROUTINE and LOW share LOW. */
export function fsmPriority(p: MaintenancePriority): FsmJobPriority {
  return TO_FSM[p];
}

/**
 * When a further recommendation is covered by an existing open job, the job's priority may be
 * raised to the new one, never lowered: lowering is a dispatch decision made in the FSM.
 * Returns the priority to set, or null when nothing changes.
 */
export function fsmPriorityRaise(current: string | null, wanted: FsmJobPriority): FsmJobPriority | null {
  if (current == null || !(current in FSM_RANK)) return wanted;
  return FSM_RANK[wanted] > FSM_RANK[current as FsmJobPriority] ? wanted : null;
}

// ---------------------------------------------------------------- workflow

/**
 * The workflow for an approved recommendation, or null when the FSM integration is off.
 * An engineering review is desk work by an engineer, not a site visit: it is never created
 * automatically, whatever the settings say.
 */
export function workflowFor(settings: FsmIntegrationSettingsDocument | null, outcome: RecommendationOutcome): { workflow: WorkOrderWorkflow; reason: string } | null {
  if (!settings || !settings.enabled) return null;
  if (outcome === 'CONTINUE_MONITORING') return null;
  const chosen = settings.creation.byOutcome?.[outcome];
  const workflow = chosen ?? settings.creation.default;
  if (outcome === 'ENGINEERING_REVIEW' && workflow !== 'MANUAL') {
    return { workflow: 'MANUAL', reason: 'An engineering review is never sent to the FSM without a person starting it' };
  }
  return { workflow, reason: chosen ? `Settings: ${outcome} uses ${workflow}` : `Settings: default workflow ${workflow}` };
}

/** Request status transitions. CREATED, LINKED, REJECTED and CANCELLED are final. */
const REQUEST: Record<WorkOrderRequestStatus, WorkOrderRequestStatus[]> = {
  PENDING_APPROVAL: ['QUEUED', 'REJECTED', 'CANCELLED'],
  QUEUED: ['CREATED', 'LINKED', 'FAILED', 'CANCELLED'],
  FAILED: ['QUEUED', 'CANCELLED'],
  CREATED: [],
  LINKED: [],
  REJECTED: [],
  CANCELLED: [],
};
export function requestTransitionAllowed(from: WorkOrderRequestStatus, to: WorkOrderRequestStatus): boolean {
  return REQUEST[from].includes(to);
}
/** A request still on its way to a work order (one per recommendation at a time). */
export const IN_FLIGHT_REQUEST_STATUSES: readonly WorkOrderRequestStatus[] = ['PENDING_APPROVAL', 'QUEUED', 'FAILED'];

// ---------------------------------------------------------------- settings check

const SETTINGS_FIELDS = ['enabled', 'fsmCompanyId', 'creation', 'jobTypeId'];

/** Validates an FSM integration settings document. Returns the issues; an empty list means valid. */
export function checkFsmSettings(doc: unknown): string[] {
  const issues: string[] = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['The settings must be an object'];
  const d = doc as Record<string, unknown>;
  for (const k of Object.keys(d)) if (!SETTINGS_FIELDS.includes(k)) issues.push(`Unknown field ${k}`);
  if (typeof d.enabled !== 'boolean') issues.push('enabled must be true or false');
  if (typeof d.fsmCompanyId !== 'string' || !d.fsmCompanyId.trim() || d.fsmCompanyId.length > 100) issues.push('fsmCompanyId must name the company in the FSM');
  if (d.jobTypeId !== undefined && (typeof d.jobTypeId !== 'string' || !d.jobTypeId.trim())) issues.push('jobTypeId must be an FSM job type id');
  const c = d.creation;
  if (!c || typeof c !== 'object' || Array.isArray(c)) {
    issues.push('creation must be an object with a default workflow');
    return issues;
  }
  const cr = c as Record<string, unknown>;
  for (const k of Object.keys(cr)) if (!['default', 'byOutcome'].includes(k)) issues.push(`Unknown field creation.${k}`);
  if (!(WORK_ORDER_WORKFLOWS as readonly unknown[]).includes(cr.default)) issues.push(`creation.default must be one of ${WORK_ORDER_WORKFLOWS.join(', ')}`);
  if (cr.byOutcome !== undefined) {
    if (!cr.byOutcome || typeof cr.byOutcome !== 'object' || Array.isArray(cr.byOutcome)) issues.push('creation.byOutcome must be an object');
    else for (const [o, w] of Object.entries(cr.byOutcome)) {
      if (!(RECOMMENDATION_OUTCOMES as readonly string[]).includes(o)) issues.push(`creation.byOutcome: unknown outcome ${o}`);
      else if (o === 'CONTINUE_MONITORING') issues.push('creation.byOutcome: continue monitoring creates no work order');
      if (!(WORK_ORDER_WORKFLOWS as readonly unknown[]).includes(w)) issues.push(`creation.byOutcome.${o} must be one of ${WORK_ORDER_WORKFLOWS.join(', ')}`);
      else if (o === 'ENGINEERING_REVIEW' && w !== 'MANUAL') issues.push('creation.byOutcome.ENGINEERING_REVIEW can only be MANUAL');
    }
  }
  return issues;
}

// ---------------------------------------------------------------- FSM status meaning

export function isFsmJobStatus(s: string): s is FsmJobStatus {
  return (FSM_JOB_STATUSES as readonly string[]).includes(s);
}

/** The job is still to be done (it can address a condition). Completed work does not cover a new one. */
export function fsmJobOpen(status: string | null): boolean {
  return status == null || !['COMPLETED', 'INVOICED', 'PAID', 'CANCELLED'].includes(status);
}

export type FsmWorkPhase = 'AWAITING_DISPATCH' | 'SCHEDULED' | 'UNDER_MAINTENANCE' | 'ON_HOLD' | 'WORK_COMPLETED' | 'CANCELLED';

/**
 * How the job's FSM status reads for the condition it addresses (brief §14.1). WORK_COMPLETED is
 * the FSM's word only: it never means the equipment has recovered.
 */
export function fsmWorkPhase(status: string | null): FsmWorkPhase {
  switch (status) {
    case null:
    case 'PENDING':
      return 'AWAITING_DISPATCH';
    case 'SCHEDULED':
    case 'EN_ROUTE':
      return 'SCHEDULED';
    case 'ON_SITE':
      return 'UNDER_MAINTENANCE';
    case 'ON_HOLD':
      return 'ON_HOLD';
    case 'COMPLETED':
    case 'INVOICED':
    case 'PAID':
      return 'WORK_COMPLETED';
    case 'CANCELLED':
      return 'CANCELLED';
    default:
      throw new Error(`Unknown FSM job status ${status}`);
  }
}

/**
 * What a status change means for the link. A cancellation (or a job the FSM no longer has)
 * needs a person's follow-up decision; reopening a cancelled job withdraws that need. PAID is
 * the FSM's only terminal status, so synchronisation stops there.
 */
export function statusConsequence(from: string | null, to: string): { followUpRequired?: boolean; close: boolean } {
  if (to === 'CANCELLED') return { followUpRequired: true, close: false };
  if (from === 'CANCELLED') return { followUpRequired: false, close: false };
  return { close: to === 'PAID' };
}

// ---------------------------------------------------------------- duplicate prevention

export interface OpenWork {
  linkId: string;
  recommendationId: string | null;
  anomalyId: string | null;
  assetId: string;
  /** maintenance_requirements.id (any version): what the work is. */
  requirementId: string | null;
  fsmStatus: string | null;
  fsmJobNumber: string | null;
  closed: boolean;
  followUpRequired: boolean;
}

export type CoverReason = 'SAME_RECOMMENDATION' | 'SAME_ANOMALY' | 'SAME_CONDITION';

/**
 * The open work order that already addresses this recommendation's condition, if any (brief §12.3):
 * first one for the same recommendation, then one for the same anomaly and requirement, then one
 * on the same equipment for the same requirement. A cancelled job, completed work and a job
 * awaiting a follow-up decision cover nothing.
 */
export function coveringWorkOrder(
  candidate: { recommendationId: string; anomalyId: string | null; assetId: string; requirementId: string | null },
  open: OpenWork[],
): { link: OpenWork; reason: CoverReason } | null {
  const live = open.filter((w) => !w.closed && !w.followUpRequired && fsmJobOpen(w.fsmStatus));
  const same = live.find((w) => w.recommendationId === candidate.recommendationId);
  if (same) return { link: same, reason: 'SAME_RECOMMENDATION' };
  if (!candidate.requirementId) return null;
  const anomaly = candidate.anomalyId ? live.find((w) => w.anomalyId === candidate.anomalyId && w.requirementId === candidate.requirementId) : undefined;
  if (anomaly) return { link: anomaly, reason: 'SAME_ANOMALY' };
  const condition = live.find((w) => w.assetId === candidate.assetId && w.requirementId === candidate.requirementId);
  return condition ? { link: condition, reason: 'SAME_CONDITION' } : null;
}

// ---------------------------------------------------------------- synchronisation

export interface SyncedJob {
  status: string;
  priority: string | null;
  assignedToId: string | null;
  assignedToName: string | null;
  crewUserIds: string[];
  scheduledStart: string | null;
  scheduledEnd: string | null;
  completedAt: string | null;
}

export type SyncChange =
  | { kind: 'STATUS'; from: string | null; to: string }
  | { kind: 'ASSIGNMENT'; from: { lead: string | null; name: string | null; crew: string[] }; to: { lead: string | null; name: string | null; crew: string[] } }
  | { kind: 'SCHEDULE'; from: { start: string | null; end: string | null }; to: { start: string | null; end: string | null } }
  | { kind: 'PRIORITY'; from: string | null; to: string | null }
  | { kind: 'COMPLETED_AT'; from: string | null; to: string | null };

const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);
const iso = (v: string | null) => (v ? new Date(v).toISOString() : null);

/** The changes between the last synchronised copy and the FSM's current job. Empty when nothing changed. */
export function syncChanges(prev: SyncedJob | null, job: SyncedJob): SyncChange[] {
  const out: SyncChange[] = [];
  if (!isFsmJobStatus(job.status)) throw new Error(`Unknown FSM job status ${job.status}`);
  const p: SyncedJob = prev ?? { status: '', priority: null, assignedToId: null, assignedToName: null, crewUserIds: [], scheduledStart: null, scheduledEnd: null, completedAt: null };
  if (p.status !== job.status) out.push({ kind: 'STATUS', from: p.status || null, to: job.status });
  if (p.assignedToId !== job.assignedToId || !sameSet(p.crewUserIds, job.crewUserIds)) {
    out.push({ kind: 'ASSIGNMENT', from: { lead: p.assignedToId, name: p.assignedToName, crew: p.crewUserIds }, to: { lead: job.assignedToId, name: job.assignedToName, crew: job.crewUserIds } });
  }
  if (iso(p.scheduledStart) !== iso(job.scheduledStart) || iso(p.scheduledEnd) !== iso(job.scheduledEnd)) {
    out.push({ kind: 'SCHEDULE', from: { start: iso(p.scheduledStart), end: iso(p.scheduledEnd) }, to: { start: iso(job.scheduledStart), end: iso(job.scheduledEnd) } });
  }
  if (p.priority !== job.priority) out.push({ kind: 'PRIORITY', from: p.priority, to: job.priority });
  if (iso(p.completedAt) !== iso(job.completedAt)) out.push({ kind: 'COMPLETED_AT', from: iso(p.completedAt), to: iso(job.completedAt) });
  return out;
}

// ---------------------------------------------------------------- retry

/**
 * Seconds before the next creation attempt: exponential from `baseSeconds`, capped at `maxSeconds`.
 * Both are platform settings (FSM_RETRY_BASE_SECONDS, FSM_RETRY_MAX_SECONDS), not engineering values.
 */
export function retryDelaySeconds(attempt: number, baseSeconds: number, maxSeconds: number): number {
  const n = Math.max(1, Math.floor(attempt));
  return Math.min(maxSeconds, baseSeconds * 2 ** Math.min(n - 1, 20));
}

// ---------------------------------------------------------------- work-order content

export interface WorkOrderContentInput {
  idempotencyKey: string;
  /** Phase 4 M6: a link to the assurance record in the web app (ASSURANCE_WEB_URL), when one is configured. */
  recordUrl?: string | null;
  recordNumber: string;
  recommendation: { id: string; title: string; outcome: RecommendationOutcome; priority: MaintenancePriority; dueBy: string | null; explanation: string };
  anomaly: { id: string; severity: string | null; anomalyType: string | null; explanation: string | null; observed: unknown; detectedAt: string | null } | null;
  facility: { code: string; name: string };
  asset: { tag: string; name: string; equipmentType: string };
  component: { name: string | null; type: string } | null;
  recommendedAction: string | null;
  requirement: { key: string; title: string; version: string | number };
  procedure: { key: string; title: string; version: string | number; status: string };
  requiredEvidence: string[];
  knowledgeReferences: { referenceKey: string; title: string | null; status: string }[];
}

export interface WorkOrderContent {
  title: string;
  description: string;
  tags: string[];
  priority: FsmJobPriority;
}

const OUTCOME_ACTION: Record<RecommendationOutcome, string> = {
  CONTINUE_MONITORING: 'Continue monitoring',
  MANUAL_INSPECTION: 'Manual inspection',
  PLANNED_MAINTENANCE: 'Planned maintenance',
  URGENT_MAINTENANCE: 'Urgent maintenance',
  ENGINEERING_REVIEW: 'Engineering review',
  CRITICAL_ESCALATION: 'Critical escalation',
};

/** The tag that makes a creation idempotent: the adapter looks for it before creating a job. */
export const idempotencyTag = (key: string) => `mar:${key}`;

/** Readings at detection as lines, from whatever shape the anomaly stored. */
export function measurementLines(observed: unknown, max = 12): string[] {
  if (observed == null || typeof observed !== 'object') return [];
  const out: string[] = [];
  const walk = (prefix: string, v: unknown) => {
    if (out.length >= max) return;
    if (v == null || typeof v !== 'object' || Array.isArray(v)) {
      out.push(`${prefix}: ${Array.isArray(v) ? v.join(', ') : String(v)}`);
      return;
    }
    const o = v as Record<string, unknown>;
    if ('value' in o && (typeof o.value === 'number' || typeof o.value === 'string')) {
      out.push(`${prefix}: ${o.value}${typeof o.unit === 'string' ? ` ${o.unit}` : ''}`);
      return;
    }
    for (const [k, x] of Object.entries(o)) walk(prefix ? `${prefix}.${k}` : k, x);
  };
  walk('', observed);
  return out;
}

/**
 * The job's title, description and tags (brief §12.1). Everything is taken from records; the
 * frozen procedure version is named so the work never silently follows a later version.
 */
export function workOrderContent(i: WorkOrderContentInput): WorkOrderContent {
  const action = OUTCOME_ACTION[i.recommendation.outcome];
  const title = `${action}: ${i.recommendation.title} (${i.asset.tag})`.slice(0, 200);
  const lines: string[] = [];
  const add = (label: string, value: string | null | undefined) => { if (value) lines.push(`${label}: ${value}`); };
  lines.push('HVACtor Maintenance Assurance work order', '');
  add('Assurance record', i.recordNumber);
  add('Recommendation', i.recommendation.id);
  add('Source anomaly', i.anomaly?.id ?? 'none (raised by a person)');
  add('Facility', `${i.facility.name} (${i.facility.code})`);
  add('Equipment', `${i.asset.name} [${i.asset.tag}], ${i.asset.equipmentType}`);
  add('Component', i.component ? `${i.component.name ?? i.component.type} (${i.component.type})` : null);
  lines.push('');
  add('Condition', i.recommendation.title);
  add('Severity', i.anomaly?.severity ?? null);
  add('Anomaly type', i.anomaly?.anomalyType ?? null);
  add('Detected', i.anomaly?.detectedAt ?? null);
  add('Detection', i.anomaly?.explanation ?? null);
  const m = measurementLines(i.anomaly?.observed);
  if (m.length) lines.push('Readings at detection:', ...m.map((x) => `  - ${x}`));
  lines.push('');
  add('Maintenance priority', i.recommendation.priority);
  add('Recommended action', `${action}${i.recommendedAction ? `: ${i.recommendedAction}` : ''}`);
  add('Why', i.recommendation.explanation);
  add('Respond by', i.recommendation.dueBy);
  add('Requirement', `${i.requirement.key} v${i.requirement.version}: ${i.requirement.title}`);
  add('Procedure and inspection form', `${i.procedure.key} v${i.procedure.version} (${i.procedure.status}): ${i.procedure.title}. Complete the digital inspection for record ${i.recordNumber}.`);
  add('Open the record and inspection', i.recordUrl ?? null);
  if (i.requiredEvidence.length) lines.push('Required evidence:', ...i.requiredEvidence.map((x) => `  - ${x}`));
  if (i.knowledgeReferences.length) {
    lines.push('Engineering references:', ...i.knowledgeReferences.map((r) => `  - ${r.referenceKey}${r.title ? `: ${r.title}` : ''} (${r.status})`));
  }
  lines.push('', 'Completing this job records the work done. It does not show that the equipment condition has recovered: that is judged from the inspection, its verification and later monitoring.');
  return {
    title,
    description: lines.join('\n'),
    tags: ['assurance', idempotencyTag(i.idempotencyKey), `mar-record:${i.recordNumber}`],
    priority: fsmPriority(i.recommendation.priority),
  };
}
