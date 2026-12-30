import type { AssuranceReviewPolicyDocument, OutcomeClassification, ReviewRequirement } from '@tscrm/assurance-contracts';
import type { TransitionCheck } from './status';

/**
 * Assurance review, approval and finalization (Phase 5, brief §10.7, §11, §12). Separate from the
 * FSM work-order lifecycle and from procedure verification: a verified inspection is the input to
 * outcome assurance, not its result. All rules here are pure and tested.
 */

const RANK: Record<ReviewRequirement, number> = { AUTO: 0, SUPERVISOR: 1, ENGINEER: 2, DUAL: 3 };
const max = (a: ReviewRequirement, b: ReviewRequirement): ReviewRequirement => (RANK[b] > RANK[a] ? b : a);
const CRIT = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

export function checkReviewPolicy(doc: unknown): string[] {
  const errors: string[] = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['policy must be an object'];
  const d = doc as Record<string, unknown>;
  const req = ['SUPERVISOR', 'ENGINEER', 'DUAL'];
  for (const k of Object.keys(d)) if (!['default', 'byCriticality', 'byOutcome', 'autoFinalizeSuccessful', 'followUpOnShortfall'].includes(k)) errors.push(`unknown field ${k}`);
  if (d.default !== undefined && !req.includes(d.default as string)) errors.push('default must be SUPERVISOR, ENGINEER or DUAL');
  for (const [field, keys] of [['byCriticality', CRIT], ['byOutcome', ['SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'UNSUCCESSFUL', 'INCONCLUSIVE']]] as const) {
    const m = d[field];
    if (m === undefined) continue;
    if (!m || typeof m !== 'object') { errors.push(`${field} must be an object`); continue; }
    for (const [k, v] of Object.entries(m)) {
      if (!(keys as readonly string[]).includes(k)) errors.push(`${field}.${k} is not a valid key`);
      if (!req.includes(v as string)) errors.push(`${field}.${k} must be SUPERVISOR, ENGINEER or DUAL`);
    }
  }
  for (const f of ['autoFinalizeSuccessful', 'followUpOnShortfall']) if (d[f] !== undefined && typeof d[f] !== 'boolean') errors.push(`${f} must be true or false`);
  return errors;
}

/**
 * Who must approve a result before it is final. The strictest applicable rule wins. Results other
 * than SUCCESSFUL always need an engineer, and automatic finalization is possible only for a
 * SUCCESSFUL result on equipment that is not HIGH or CRITICAL, when the tenant opted in.
 */
export function reviewRequirement(policy: AssuranceReviewPolicyDocument | null, ctx: { criticality: string | null; classification: OutcomeClassification }): { requirement: ReviewRequirement; reasons: string[] } {
  const reasons: string[] = [];
  let r: ReviewRequirement = policy?.default ?? 'SUPERVISOR';
  reasons.push(policy?.default ? `tenant default: ${r}` : 'no review policy default: SUPERVISOR');
  if (ctx.criticality && policy?.byCriticality?.[ctx.criticality as 'LOW']) {
    const c = policy.byCriticality[ctx.criticality as 'LOW']!;
    if (RANK[c] > RANK[r]) reasons.push(`criticality ${ctx.criticality}: ${c}`);
    r = max(r, c);
  }
  if (ctx.classification !== 'PENDING_VERIFICATION' && policy?.byOutcome?.[ctx.classification]) {
    const c = policy.byOutcome[ctx.classification]!;
    if (RANK[c] > RANK[r]) reasons.push(`${ctx.classification}: ${c}`);
    r = max(r, c);
  }
  if (ctx.classification !== 'SUCCESSFUL' && RANK[r] < RANK.ENGINEER) {
    reasons.push(`${ctx.classification}: an HVAC engineer reviews every result other than SUCCESSFUL`);
    r = 'ENGINEER';
  }
  const highCrit = ctx.criticality === 'HIGH' || ctx.criticality === 'CRITICAL';
  if (r === 'SUPERVISOR' && ctx.classification === 'SUCCESSFUL' && policy?.autoFinalizeSuccessful === true && !highCrit) {
    reasons.push('SUCCESSFUL on non-critical equipment: automatic finalization (tenant policy)');
    r = 'AUTO';
  } else if (policy?.autoFinalizeSuccessful === true && ctx.classification === 'SUCCESSFUL' && highCrit) {
    reasons.push(`criticality ${ctx.criticality}: never finalized automatically`);
  }
  return { requirement: r, reasons };
}

export type DecisionKind = 'APPROVE' | 'REJECT' | 'OVERRIDE' | 'REQUEST_MEASUREMENTS' | 'FINALIZE' | 'REOPEN' | 'AMEND';

export interface DecisionView {
  kind: DecisionKind;
  decidedBy: string;
  roles: string[];
  /** The assessment the decision was taken on. Approvals count only for the current one. */
  assessmentId: string | null;
  finalOutcome?: string | null;
  createdAt: string;
}

export interface ApprovalState {
  satisfied: boolean;
  approvals: { by: string; as: 'SUPERVISOR' | 'ENGINEER' }[];
  missing: string[];
  rejectedBy: string | null;
  override: { by: string; to: string } | null;
}

/**
 * Whether the approvals recorded on the CURRENT assessment meet the requirement. Approvals of an
 * earlier assessment do not carry over: new measurements mean a new result to approve. People who
 * performed the work never count, and an override needs a second person's approval (four eyes).
 */
export function approvalState(requirement: ReviewRequirement, decisions: DecisionView[], ctx: { assessmentId: string | null; performers: string[] }): ApprovalState {
  const current = decisions.filter((d) => d.assessmentId === ctx.assessmentId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const lastReject = [...current].reverse().find((d) => d.kind === 'REJECT');
  const after = lastReject ? current.filter((d) => d.createdAt > lastReject.createdAt) : current;
  const ov = [...after].reverse().find((d) => d.kind === 'OVERRIDE');
  const approvals: ApprovalState['approvals'] = [];
  for (const d of after) {
    if (d.kind !== 'APPROVE' && d.kind !== 'OVERRIDE') continue;
    if (ctx.performers.includes(d.decidedBy) || approvals.some((a) => a.by === d.decidedBy)) continue;
    approvals.push({ by: d.decidedBy, as: d.roles.includes('HVAC_ENGINEER') ? 'ENGINEER' : 'SUPERVISOR' });
  }
  const missing: string[] = [];
  const engineers = approvals.filter((a) => a.as === 'ENGINEER').length;
  if (requirement === 'SUPERVISOR' && approvals.length < 1) missing.push('an approval by a maintenance supervisor or HVAC engineer');
  if (requirement === 'ENGINEER' && engineers < 1) missing.push('an approval by an HVAC engineer');
  if (requirement === 'DUAL') {
    if (engineers < 1) missing.push('an approval by an HVAC engineer');
    if (approvals.length < 2) missing.push('a second approval by a different supervisor or engineer');
  }
  if (ov && !approvals.some((a) => a.by !== ov.decidedBy)) missing.push('an approval of the override by someone other than the engineer who made it');
  if (lastReject && !after.some((d) => d.kind === 'APPROVE' || d.kind === 'OVERRIDE')) missing.push('a new decision after the rejection');
  return {
    satisfied: missing.length === 0 && (requirement === 'AUTO' || approvals.length > 0),
    approvals, missing,
    rejectedBy: lastReject && !after.length ? lastReject.decidedBy : null,
    override: ov ? { by: ov.decidedBy, to: ov.finalOutcome ?? '' } : null,
  };
}

/** An engineering override of the automated outcome (brief §10.7). The automated result is kept beside it. */
export function checkOverride(a: { userId: string; roles: string[] }, ctx: { performers: string[]; automated: OutcomeClassification; to: string; reason?: string | null; explanation?: string | null; sealed: boolean }): TransitionCheck {
  if (ctx.sealed) return { allowed: false, reason: 'The record is final; reopen it or add an amendment' };
  if (!a.roles.includes('HVAC_ENGINEER')) return { allowed: false, reason: 'Only an HVAC engineer can override an automated outcome' };
  if (ctx.performers.includes(a.userId)) return { allowed: false, reason: 'Segregation of duties: the person who performed the work cannot override its outcome' };
  if (ctx.automated === 'PENDING_VERIFICATION') return { allowed: false, reason: 'There is no automated outcome yet to override' };
  if (!['SUCCESSFUL', 'PARTIALLY_SUCCESSFUL', 'UNSUCCESSFUL', 'INCONCLUSIVE'].includes(ctx.to)) return { allowed: false, reason: `Unknown outcome ${ctx.to}` };
  if (ctx.to === ctx.automated) return { allowed: false, reason: 'The override must differ from the automated outcome; approve it instead' };
  if (!ctx.reason || ctx.reason.trim().length < 20) return { allowed: false, reason: 'An override needs a reason (min 20 characters)' };
  if (!ctx.explanation || ctx.explanation.trim().length < 20) return { allowed: false, reason: 'An override needs an engineering explanation (min 20 characters)' };
  return { allowed: true };
}

export interface FinalizeState {
  sealed: boolean;
  verificationStatus: string;
  executionStatus: string;
  classification: OutcomeClassification | null;
  /** Override target, if any; otherwise the automated classification is final. */
  finalOutcome: string | null;
  requirement: ReviewRequirement;
  approval: ApprovalState;
  openRequests: number;
}

export function canFinalize(s: FinalizeState): TransitionCheck {
  if (s.sealed) return { allowed: false, reason: 'The record is already final' };
  if (s.executionStatus === 'CANCELLED') return { allowed: true };
  if (s.verificationStatus !== 'VERIFIED') return { allowed: false, reason: `The inspection must be verified first (verification is ${s.verificationStatus})` };
  if (!s.classification || s.classification === 'PENDING_VERIFICATION') return { allowed: false, reason: 'The outcome is still pending measurements' };
  const outcome = s.finalOutcome ?? s.classification;
  if (outcome === 'INCONCLUSIVE') return { allowed: false, reason: 'An INCONCLUSIVE outcome cannot be finalized: provide the missing measurements or evidence, or an engineer resolves it by override' };
  if (s.openRequests > 0) return { allowed: false, reason: `${s.openRequests} measurement request(s) are still open` };
  if (s.approval.rejectedBy) return { allowed: false, reason: 'The result was rejected; it needs a new assessment or an override' };
  if (s.requirement === 'AUTO' && !s.finalOutcome) return { allowed: true };
  if (!s.approval.satisfied) return { allowed: false, reason: `Approval still needed: ${s.approval.missing.join('; ') || s.requirement}` };
  return { allowed: true };
}

export function canReopen(a: { roles: string[] }, s: { sealed: boolean; reopened: boolean; reason?: string | null }): TransitionCheck {
  if (!s.sealed) return { allowed: false, reason: 'Only a final record is reopened; before that, request measurements or return the inspection' };
  if (s.reopened) return { allowed: false, reason: 'The record has already been reopened; continue in its follow-up' };
  if (!a.roles.some((r) => r === 'HVAC_ENGINEER' || r === 'MAINTENANCE_SUPERVISOR' || r === 'FACILITY_MANAGER')) return { allowed: false, reason: 'Only an HVAC engineer, maintenance supervisor or facility manager can reopen' };
  if (!s.reason || s.reason.trim().length < 20) return { allowed: false, reason: 'Reopening needs a reason (min 20 characters)' };
  return { allowed: true };
}

// ---------------------------------------------------------------- lifecycle stage

export const ASSURANCE_STAGES = [
  'NOT_STARTED', 'AWAITING_PRE_MEASUREMENTS', 'PRE_MAINTENANCE_CAPTURED', 'MAINTENANCE_IN_PROGRESS', 'AWAITING_POST_MEASUREMENTS',
  'AWAITING_VERIFICATION', 'PENDING_ENGINEERING_REVIEW', 'VERIFIED_SUCCESSFUL', 'VERIFIED_PARTIALLY_SUCCESSFUL', 'VERIFIED_UNSUCCESSFUL',
  'INCONCLUSIVE', 'REOPENED', 'CANCELLED',
] as const;
export type AssuranceStage = (typeof ASSURANCE_STAGES)[number];

export interface StageInput {
  execution: string;
  verification: string;
  inspection: { status: string; preRequired: string[]; preCaptured: string[]; postRequired: string[]; postCaptured: string[]; workStarted: boolean } | null;
  classification: OutcomeClassification | null;
  finalOutcome: string | null;
  sealed: boolean;
  reopened: boolean;
  requirement: ReviewRequirement | null;
  approval: ApprovalState | null;
}

/**
 * The assurance lifecycle (brief §11.2), derived from the checked statuses, the captured
 * measurements and the recorded decisions. It is never stored, so it cannot drift, and no action
 * moves it except through those checked transitions.
 */
export function assuranceStage(s: StageInput): { stage: AssuranceStage; detail: string } {
  if (s.execution === 'CANCELLED') return { stage: 'CANCELLED', detail: 'The work was cancelled' };
  if (s.sealed) {
    if (s.reopened) return { stage: 'REOPENED', detail: 'Final record reopened; the follow-up cycle carries the work on' };
    const o = s.finalOutcome ?? s.classification;
    return o === 'SUCCESSFUL' ? { stage: 'VERIFIED_SUCCESSFUL', detail: 'Final' } : o === 'PARTIALLY_SUCCESSFUL' ? { stage: 'VERIFIED_PARTIALLY_SUCCESSFUL', detail: 'Final' } : { stage: 'VERIFIED_UNSUCCESSFUL', detail: 'Final' };
  }
  const i = s.inspection;
  if (!i || i.status === 'NOT_STARTED') return { stage: 'NOT_STARTED', detail: 'The inspection has not started' };
  if (i.status === 'IN_PROGRESS' || i.status === 'RETURNED') {
    const preMissing = i.preRequired.filter((k) => !i.preCaptured.includes(k));
    if (preMissing.length) return { stage: 'AWAITING_PRE_MEASUREMENTS', detail: `Pre-maintenance measurements to capture: ${preMissing.join(', ')}` };
    if (!i.workStarted) return { stage: 'PRE_MAINTENANCE_CAPTURED', detail: 'Pre-maintenance condition captured; maintenance not started' };
    const postMissing = i.postRequired.filter((k) => !i.postCaptured.includes(k));
    if (postMissing.length && i.postCaptured.length === 0) return { stage: 'MAINTENANCE_IN_PROGRESS', detail: 'Maintenance in progress' };
    if (postMissing.length) return { stage: 'AWAITING_POST_MEASUREMENTS', detail: `Post-maintenance measurements to capture: ${postMissing.join(', ')}` };
    return { stage: 'MAINTENANCE_IN_PROGRESS', detail: 'Measurements captured; the inspection is not submitted' };
  }
  if (s.verification !== 'VERIFIED') return { stage: 'AWAITING_VERIFICATION', detail: `Procedure verification is ${s.verification}` };
  if (!s.classification || s.classification === 'PENDING_VERIFICATION') return { stage: 'AWAITING_POST_MEASUREMENTS', detail: 'Waiting for post-maintenance observation' };
  if ((s.finalOutcome ?? s.classification) === 'INCONCLUSIVE') return { stage: 'INCONCLUSIVE', detail: 'The outcome cannot be established yet' };
  if (s.approval && !s.approval.satisfied && (s.requirement === 'ENGINEER' || s.requirement === 'DUAL') && !s.approval.approvals.some((a) => a.as === 'ENGINEER')) {
    return { stage: 'PENDING_ENGINEERING_REVIEW', detail: `Needs ${s.approval.missing.join('; ')}` };
  }
  return { stage: 'AWAITING_VERIFICATION', detail: s.approval?.satisfied ? 'Approved; ready to finalize' : `Needs ${s.approval?.missing.join('; ') || 'approval'}` };
}
