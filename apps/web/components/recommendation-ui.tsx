import { outcomeWords, priorityWords } from '@/lib/condition-words';
import { Chip, type Tone } from './ui';

/** Display helpers for maintenance recommendations (Phase 4 M4). */
export const niceLabel = (v: string) => v.replaceAll('_', ' ').toLowerCase();

const OUTCOME_TONE: Record<string, Tone> = {
  CONTINUE_MONITORING: 'neutral', MANUAL_INSPECTION: 'info', PLANNED_MAINTENANCE: 'brand', URGENT_MAINTENANCE: 'warn', ENGINEERING_REVIEW: 'accent', CRITICAL_ESCALATION: 'bad',
};
const PRIORITY_TONE: Record<string, Tone> = { ROUTINE: 'neutral', LOW: 'neutral', MEDIUM: 'info', HIGH: 'warn', EMERGENCY: 'bad' };

export function OutcomeChip({ outcome }: { outcome: string }) {
  return <Chip tone={OUTCOME_TONE[outcome] ?? 'neutral'}>{outcomeWords(outcome)}</Chip>;
}
export function PriorityChip({ priority }: { priority: string }) {
  return <Chip tone={PRIORITY_TONE[priority] ?? 'neutral'}>{priorityWords(priority)} priority</Chip>;
}
/** Instrumentation is shown apart: it is about the sensor, never the equipment. */
export function PathChip({ path }: { path: string }) {
  return <Chip tone={path === 'INSTRUMENTATION' ? 'accent' : 'neutral'}>{path === 'INSTRUMENTATION' ? 'Sensor check, not the equipment' : niceLabel(path)}</Chip>;
}
export function SourceChip({ source }: { source: string }) {
  return source === 'RULE' ? null : <Chip tone={source === 'AI_ASSISTED' ? 'accent' : 'neutral'}>{source === 'AI_ASSISTED' ? 'AI-assisted' : 'manual'}</Chip>;
}
/** Work-order status of a recommendation, from its assurance records and their FSM links. */
export function workStatus(records: { recordNumber: string; assuranceStatus: string; workOrderLinks: { fsmJobNumber: string | null; fsmStatus: string | null }[] }[]): string {
  if (!records.length) return 'no work opened';
  return records.map((r) => {
    const wo = r.workOrderLinks[0];
    return `${r.recordNumber} ${niceLabel(r.assuranceStatus)}${wo ? ` · work order ${wo.fsmJobNumber ?? ''} ${wo.fsmStatus ? niceLabel(wo.fsmStatus) : ''}`.trimEnd() : ' · no work order yet'}`;
  }).join('; ');
}
