import { Badge } from './ui';

export interface PilotRow {
  id: string; code: string; name: string; kind: 'PILOT' | 'DEMONSTRATION' | 'VALIDATION'; dataClassification: 'ACTUAL' | 'SIMULATED' | 'MIXED';
  status: string; facilityId: string; assetIds: string[]; startsOn: string | null; endsOn: string | null; createdAt: string; objectives: string | null;
  reviews: { id: string; decision: string | null; blockingGaps: number; warnings: number; preparedAt: string; preparedBy: string; decidedBy: string | null; decidedAt: string | null; decisionComment: string | null; checklistSha256: string; note: string | null }[];
}

/** A pilot ACTIVE is a deployment state, not an anomaly: shown with the "running" tone. */
export function PilotStatus({ status }: { status: string }) {
  return status === 'ACTIVE' ? <Badge status="ONLINE" label="active" /> : <Badge status={status} />;
}

/** What the data under a deployment or run is. Only ACTUAL is site data. */
export function Classification({ value }: { value: string }) {
  return <Badge status={value === 'ACTUAL' ? 'VERIFIED' : 'UNKNOWN'} label={value} title={value === 'ACTUAL' ? 'Data from site equipment' : 'Simulated, controlled or mixed data: not pilot performance'} />;
}
