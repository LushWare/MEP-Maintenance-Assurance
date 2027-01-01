import { Badge } from './ui';

export interface PilotRow {
  id: string; code: string; name: string; kind: 'PILOT' | 'DEMONSTRATION' | 'VALIDATION'; dataClassification: 'ACTUAL' | 'SIMULATED' | 'MIXED';
  status: string; facilityId: string; assetIds: string[]; startsOn: string | null; endsOn: string | null; createdAt: string; objectives: string | null;
  reviews: { id: string; decision: string | null; blockingGaps: number; warnings: number; preparedAt: string; preparedBy: string; decidedBy: string | null; decidedAt: string | null; decisionComment: string | null; checklistSha256: string; note: string | null }[];
}

/** Plain words for each deployment status. */
export const PILOT_STATUS: Record<string, { label: string; badge: string; help: string }> = {
  PLANNING: { label: 'Planning', badge: 'PLANNING', help: 'Being set up. Nothing is checked yet.' },
  COMMISSIONING: { label: 'Getting ready', badge: 'COMMISSIONING', help: 'The readiness checklist is being worked through and signed off.' },
  ACTIVE: { label: 'Running', badge: 'ONLINE', help: 'Signed off and running.' },
  SUSPENDED: { label: 'Paused', badge: 'SUSPENDED', help: 'Stopped for now. It can only be closed from here.' },
  CLOSED: { label: 'Closed', badge: 'CLOSED', help: 'Finished. Its history is kept.' },
};

export const KIND_WORDS: Record<string, { label: string; help: string }> = {
  PILOT: { label: 'Site pilot', help: 'Runs on real equipment at a site to see how the platform performs there.' },
  VALIDATION: { label: 'Validation', help: 'Checks the software behaves as specified.' },
  DEMONSTRATION: { label: 'Demonstration', help: 'Shows the platform to people. Always on simulated data.' },
};

export const DATA_WORDS: Record<string, { label: string; help: string }> = {
  ACTUAL: { label: 'Real site data', help: 'Readings from real equipment on site.' },
  SIMULATED: { label: 'Simulated data', help: 'Made-up or replayed readings. Shows how the software behaves, not how a site performs.' },
  MIXED: { label: 'Mixed data', help: 'Some real readings and some simulated ones. Not counted as site performance.' },
};

/** A pilot ACTIVE is a deployment state, not an anomaly: shown with the "running" tone. */
export function PilotStatus({ status }: { status: string }) {
  const s = PILOT_STATUS[status];
  return s ? <Badge status={s.badge} label={s.label} title={s.help} /> : <Badge status={status} />;
}

/** What the data under a deployment or run is. Only ACTUAL is site data. */
export function Classification({ value }: { value: string }) {
  return <Badge status={value === 'ACTUAL' ? 'VERIFIED' : 'UNKNOWN'} label={DATA_WORDS[value]?.label ?? value} title={DATA_WORDS[value]?.help ?? value} />;
}

/** Where the deployment's sign-off stands, in a sentence. */
export function readiness(p: Pick<PilotRow, 'status' | 'reviews'>): { text: string; tone: 'ok' | 'warn' | 'bad' | 'muted' } {
  const r = p.reviews[0];
  if (p.status === 'ACTIVE') return { text: 'Signed off and running', tone: 'ok' };
  if (p.status === 'CLOSED') return { text: 'Closed', tone: 'muted' };
  if (p.status === 'SUSPENDED') return { text: 'Paused', tone: 'warn' };
  if (!r) return { text: 'Readiness not checked yet', tone: 'muted' };
  if (r.decision === 'APPROVED') return { text: 'Signed off, ready to start', tone: 'ok' };
  if (r.decision === 'REJECTED') return { text: 'Sign-off turned down', tone: 'bad' };
  if (r.blockingGaps > 0) return { text: `${r.blockingGaps} thing${r.blockingGaps === 1 ? '' : 's'} to fix before sign-off`, tone: 'bad' };
  return { text: 'Waiting for an engineer to sign off', tone: 'warn' };
}
