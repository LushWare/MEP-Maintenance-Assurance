/** Sensor commissioning checks (telemetry-service) in plain words. */

export interface Check { key: string; status: string; detail: string }
export interface Comparison { telemetryMean: number; referenceValue: number; unit: string; difference: number; allowed: number | null; within: boolean | null }
export interface CommissioningRecord {
  id: string; dataPointId: string; gatewayId: string | null; assetId: string | null; parameterKey: string | null;
  result: 'PASSED' | 'FAILED'; checks: Check[];
  referenceCheck: { comparison: Comparison | null } | null;
  performedBy: string; performedAt: string;
  verificationDecision: 'ACCEPTED' | 'REJECTED' | null; verifiedBy: string | null; verifiedAt: string | null; verificationComment: string | null;
}

export const CHECK_LABEL: Record<string, string> = {
  DEVICE_IDENTIFIED: 'Device identified',
  MEASUREMENT_TYPE: 'Measures the right thing',
  MEASUREMENT_RANGE: 'Range suits the measurement',
  UNIT_MATCHES_PARAMETER: 'Unit matches the equipment parameter',
  ACCURACY_STATED: 'Sensor accuracy stated',
  INSTALLATION_LOCATION: 'Installation location recorded',
  MAPPED_TO_EQUIPMENT: 'Linked to equipment',
  GATEWAY_ASSOCIATED: 'Connected to a gateway',
  COMMUNICATION_CONFIGURED: 'Communication set up',
  CALIBRATION_VALID: 'Calibration in date',
  COMMUNICATING: 'Sending readings',
  READINGS_USABLE: 'Readings are usable',
  REFERENCE_CHECK: 'Agrees with a reference instrument',
  VERIFICATION_EVIDENCE: 'Evidence attached',
};
export const checkLabel = (key: string) => CHECK_LABEL[key] ?? key.charAt(0) + key.slice(1).toLowerCase().replace(/_/g, ' ');

export const failed = (c: Check) => c.status === 'FAIL' || c.status === 'MISSING';
export const applicable = (c: Check) => c.status !== 'NOT_APPLICABLE';

/** Where a record stands, for filtering and badges. */
export type Stage = 'TO_VERIFY' | 'ACCEPTED' | 'REJECTED' | 'FAILED';
export function stageOf(r: Pick<CommissioningRecord, 'result' | 'verificationDecision'>): Stage {
  if (r.verificationDecision === 'ACCEPTED') return 'ACCEPTED';
  if (r.verificationDecision === 'REJECTED') return 'REJECTED';
  return r.result === 'PASSED' ? 'TO_VERIFY' : 'FAILED';
}
export const STAGE: Record<Stage, { label: string; badge: string }> = {
  TO_VERIFY: { label: 'Passed, waiting for verification', badge: 'PENDING' },
  ACCEPTED: { label: 'Commissioned', badge: 'ACCEPTED' },
  REJECTED: { label: 'Rejected', badge: 'REJECTED' },
  FAILED: { label: 'Failed checks', badge: 'FAIL' },
};

const round = (v: number) => String(+v.toFixed(3));

/** "Sensor read 141 Pa, the reference instrument 140 Pa: 1 apart, allowed ±5." */
export function comparisonWords(c: Comparison): string {
  const allowed = c.allowed === null ? 'no allowed difference could be worked out (accuracy or uncertainty not stated)' : `allowed ±${round(c.allowed)}`;
  return `Sensor read ${round(c.telemetryMean)} ${c.unit}, the reference instrument ${round(c.referenceValue)} ${c.unit}: ${round(Math.abs(c.difference))} apart, ${allowed}.`;
}
