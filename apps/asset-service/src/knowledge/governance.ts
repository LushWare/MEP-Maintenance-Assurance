import { createHash } from 'node:crypto';
import { canonicalJson } from '@tscrm/assurance-contracts';

/**
 * Governance rules for engineering knowledge, as pure functions (doc 22 §5). The database
 * enforces the same rules again (CHECKs and triggers in 20261229000000_engineering_knowledge).
 */

export type Status = 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'SUPERSEDED' | 'RETIRED' | 'REJECTED';

/** Text, applicability, sources and links change only while DRAFT or REJECTED. */
export const isEditable = (s: Status): boolean => s === 'DRAFT' || s === 'REJECTED';

/** On-screen names: the shared ApprovalStatus enum calls "archived" RETIRED. */
export const STATUS_LABEL: Record<Status, string> = {
  DRAFT: 'Draft', IN_REVIEW: 'Under review', APPROVED: 'Approved', SUPERSEDED: 'Superseded', RETIRED: 'Archived', REJECTED: 'Rejected',
};

export interface DigestItem {
  knowledgeKey: string;
  version: number;
  category: string;
  kind: string | null;
  title: string;
  summary: string | null;
  body: string | null;
  equipmentTypeKeys: string[];
  componentTypes: string[];
  parameterKeys: string[];
  manufacturer: string | null;
  modelPattern: string | null;
}
export interface DigestSource { referenceId: string; documentVersionId: string | null; locator: string | null; excerpt: string | null }
export interface DigestLink { fromType: string; fromKey: string; relation: string; toType: string; toKey: string; note: string | null }

const sortBy = <T>(xs: T[], key: (x: T) => string): T[] => [...xs].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));

/**
 * SHA-256 of exactly what is approved: the item's content, its citations and its links.
 * Stored on the approval as subject_sha256, so the approved knowledge can always be re-checked.
 */
export function knowledgeDigest(item: DigestItem, sources: DigestSource[], links: DigestLink[]): string {
  // Only the content fields: a database row also carries id, status and timestamps, which change
  // on approval and must not be part of what was approved.
  const doc = {
    knowledgeKey: item.knowledgeKey,
    version: item.version,
    category: item.category,
    kind: item.kind ?? null,
    title: item.title,
    summary: item.summary ?? null,
    body: item.body ?? null,
    manufacturer: item.manufacturer ?? null,
    modelPattern: item.modelPattern ?? null,
    equipmentTypeKeys: [...item.equipmentTypeKeys].sort(),
    componentTypes: [...item.componentTypes].sort(),
    parameterKeys: [...item.parameterKeys].sort(),
    sources: sortBy(sources.map((s) => ({ referenceId: s.referenceId, documentVersionId: s.documentVersionId, locator: s.locator, excerpt: s.excerpt })), (s) => `${s.referenceId}|${s.documentVersionId}|${s.locator}`),
    links: sortBy(links.map((l) => ({ fromType: l.fromType, fromKey: l.fromKey, relation: l.relation, toType: l.toType, toKey: l.toKey, note: l.note })), (l) => `${l.fromType}:${l.fromKey}|${l.relation}|${l.toType}:${l.toKey}`),
  };
  return createHash('sha256').update(canonicalJson(doc)).digest('hex');
}

export interface SourceState {
  referenceKey: string;
  referenceStatus: Status;
  documentVersionNo: number | null;
  documentVersionStatus: Status | null;
}

/** Why an item cannot be submitted for review (empty = it can). */
export function submissionProblems(item: { status: Status; summary: string | null }, sources: SourceState[]): string[] {
  const p: string[] = [];
  if (!isEditable(item.status)) p.push(`The item is ${STATUS_LABEL[item.status].toLowerCase()}; only a draft or rejected item can be submitted`);
  if (!item.summary?.trim()) p.push('A summary is required');
  if (sources.length === 0) p.push('Cite at least one source document: knowledge without a source cannot be approved');
  for (const s of sources) if (s.referenceStatus === 'RETIRED' || s.referenceStatus === 'REJECTED') p.push(`Source ${s.referenceKey} is ${STATUS_LABEL[s.referenceStatus].toLowerCase()}`);
  return p;
}

/**
 * Why an approver cannot approve (empty = they can). Four eyes: neither the author nor the
 * submitter may approve, and every cited document (and the cited file version) must itself be
 * approved, so approved knowledge always rests on approved sources.
 */
export function approvalProblems(
  item: { status: Status; createdBy: string | null; submittedBy: string | null },
  sources: SourceState[],
  approverId: string,
): string[] {
  const p: string[] = [];
  if (item.status !== 'IN_REVIEW') p.push(`The item is ${STATUS_LABEL[item.status].toLowerCase()}, not under review`);
  if (item.createdBy === approverId) p.push('You wrote this item: another engineer must approve it');
  else if (item.submittedBy === approverId) p.push('You submitted this item: another engineer must approve it');
  if (sources.length === 0) p.push('The item cites no source');
  for (const s of sources) {
    if (s.referenceStatus !== 'APPROVED') p.push(`Source ${s.referenceKey} is not approved (${STATUS_LABEL[s.referenceStatus].toLowerCase()})`);
    if (s.documentVersionNo !== null && s.documentVersionStatus !== 'APPROVED' && s.documentVersionStatus !== 'SUPERSEDED') {
      p.push(`Source ${s.referenceKey} version ${s.documentVersionNo} has not been approved`);
    }
  }
  return p;
}

/** Which statuses retrieval treats as authoritative. Drafts may be shown, always labelled. */
export const AUTHORITATIVE: readonly Status[] = ['APPROVED'];
export const RESEARCH_ONLY: readonly Status[] = ['DRAFT', 'IN_REVIEW'];
