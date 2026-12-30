import { Badge, Chip } from './ui';

const nice = (v: string) => v.replaceAll('_', ' ').toLowerCase();
const STAGE_BADGE: Record<string, string> = { NEW: 'OPEN', ESCALATED: 'CRITICAL', ASSIGNED: 'IN_PROGRESS', ACKNOWLEDGED: 'ACKNOWLEDGED', RESOLVED: 'COMPLETED', CLOSED: 'CLOSED' };

/** The derived lifecycle stage of an alert, with text (never colour alone). */
export function StageBadge({ stage }: { stage: string }) {
  return <Badge status={STAGE_BADGE[stage] ?? stage} label={nice(stage)} />;
}

export function KindChip({ kind }: { kind: string }) {
  return <Chip tone={kind === 'SENSOR' || kind === 'COMMUNICATION' ? 'info' : kind === 'TREND' ? 'accent' : 'neutral'}>{nice(kind)}</Chip>;
}
