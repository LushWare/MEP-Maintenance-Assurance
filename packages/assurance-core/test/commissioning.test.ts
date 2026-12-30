import { assessCommissioning, commissioningSnapshot, commissioningStatus, sensorAllowance, type CommissioningInput } from '../src';

/** TEST FIXTURES ONLY: arbitrary numbers that exercise logic paths, not sensor specifications. */
const AT = '2027-01-10T10:00:00.000Z';
function input(over: Partial<CommissioningInput> = {}): CommissioningInput {
  return {
    at: AT,
    dataPoint: { id: 'dp1', externalRef: 'AHU/dp', source: 'SENSOR', valueType: 'NUMBER', unit: 'Pa', measurementType: 'differential pressure', measurementRangeMin: 0, measurementRangeMax: 1000, staleAfterSeconds: 300, status: 'ACTIVE', installationLocation: 'across final filter bank' },
    device: { id: 'dev1', manufacturer: 'Maker', model: 'M-1', serialNumber: 'S-1', protocol: 'MODBUS_RTU', address: 'rtu1/11', accuracy: { value: 1, basis: 'PERCENT_OF_SPAN', source: 'datasheet' } },
    gateway: { id: 'gw1', serialNumber: 'GW-1', status: 'ONLINE', lastSeenAt: AT },
    mapping: { id: 'm1', assetId: 'a1', parameterKey: 'ahu.final_filter.dp', parameterUnit: 'Pa', componentId: 'c1' },
    calibration: { id: 'cal1', calibratedAt: '2026-12-01T00:00:00Z', dueAt: '2027-12-01T00:00:00Z', result: 'PASS' },
    window: { from: '2027-01-10T09:55:00Z', to: AT, good: 10, uncertain: 0, bad: 0, goodMean: 205, flags: {} },
    reference: { value: 200, unit: 'Pa', measuredAt: AT, instrument: { kind: 'manometer', serialNumber: 'I-1', calibrationValidUntil: '2027-06-01T00:00:00Z', uncertainty: 2 } },
    evidence: [{ kind: 'PHOTO', ref: 'doc:install-photo' }],
    ...over,
  };
}
const check = (a: ReturnType<typeof assessCommissioning>, key: string) => a.checks.find((c) => c.key === key)!;

describe('sensor commissioning', () => {
  it('passes when every fact is present and the reference agrees within stated accuracy + instrument uncertainty', () => {
    const a = assessCommissioning(input());
    expect(a.result).toBe('PASSED');
    expect(a.blocking).toEqual([]);
    // span 1000 Pa x 1 % = 10 Pa, + 2 Pa instrument = 12 Pa; difference 5 Pa
    expect(a.referenceComparison).toMatchObject({ difference: 5, allowed: 12, sensorAllowance: 10, instrumentAllowance: 2, within: true });
  });

  it('fails the reference check when the difference exceeds the stated allowance', () => {
    const a = assessCommissioning(input({ window: { ...input().window, goodMean: 215 } }));
    expect(check(a, 'REFERENCE_CHECK').status).toBe('FAIL');
    expect(a.result).toBe('FAILED');
    expect(a.blocking).toContain('REFERENCE_CHECK');
  });

  it('never passes the reference check without a stated accuracy (MISSING, not PASS)', () => {
    const d = input().device!;
    const a = assessCommissioning(input({ device: { ...d, accuracy: null } }));
    expect(check(a, 'ACCURACY_STATED').status).toBe('MISSING');
    expect(check(a, 'REFERENCE_CHECK').status).toBe('MISSING');
    expect(a.referenceComparison?.within).toBeNull();
    expect(a.result).toBe('FAILED');
  });

  it('never passes without the instrument uncertainty, and refuses an expired instrument', () => {
    const r = input().reference!;
    expect(check(assessCommissioning(input({ reference: { ...r, instrument: { ...r.instrument, uncertainty: null } } })), 'REFERENCE_CHECK').status).toBe('MISSING');
    expect(check(assessCommissioning(input({ reference: { ...r, instrument: { ...r.instrument, calibrationValidUntil: '2026-01-01T00:00:00Z' } } })), 'REFERENCE_CHECK').status).toBe('FAIL');
    expect(check(assessCommissioning(input({ reference: { ...r, instrument: { ...r.instrument, calibrationValidUntil: null } } })), 'REFERENCE_CHECK').status).toBe('FAIL');
  });

  it('refuses a reference taken outside the telemetry window', () => {
    const r = input().reference!;
    expect(check(assessCommissioning(input({ reference: { ...r, measuredAt: '2027-01-10T09:00:00Z' } })), 'REFERENCE_CHECK').detail).toContain('outside the telemetry window');
  });

  it('accepts a reference stamped just after the window end (device clock ahead), not one far after (DEF-006)', () => {
    const r = input().reference!;
    expect(check(assessCommissioning(input({ reference: { ...r, measuredAt: '2027-01-10T10:00:00.002Z' } })), 'REFERENCE_CHECK').status).toBe('PASS');
    expect(check(assessCommissioning(input({ reference: { ...r, measuredAt: '2027-01-10T10:06:00.000Z' } })), 'REFERENCE_CHECK').detail).toContain('outside the telemetry window');
  });

  it('converts the reference unit and refuses incompatible units', () => {
    const r = input().reference!;
    const kpa = assessCommissioning(input({ reference: { ...r, value: 0.2, unit: 'kPa', instrument: { ...r.instrument, uncertainty: 0.002, uncertaintyUnit: 'kPa' } } }));
    expect(kpa.referenceComparison?.referenceValue).toBeCloseTo(200);
    expect(kpa.referenceComparison?.instrumentAllowance).toBeCloseTo(2);
    expect(check(kpa, 'REFERENCE_CHECK').status).toBe('PASS');
    expect(check(assessCommissioning(input({ reference: { ...r, unit: '°C' } })), 'REFERENCE_CHECK').status).toBe('FAIL');
  });

  it('needs GOOD telemetry for the reference check, and treats unusable readings as a failure', () => {
    const none = assessCommissioning(input({ window: { ...input().window, good: 0, bad: 0, goodMean: null } }));
    expect(check(none, 'COMMUNICATING').status).toBe('FAIL');
    expect(check(none, 'REFERENCE_CHECK').status).toBe('MISSING');
    const bad = assessCommissioning(input({ window: { ...input().window, bad: 3, flags: { OUT_OF_SENSOR_RANGE: 3 } } }));
    expect(check(bad, 'READINGS_USABLE')).toMatchObject({ status: 'FAIL' });
    expect(check(bad, 'READINGS_USABLE').detail).toContain('OUT_OF_SENSOR_RANGE×3');
  });

  it('checks calibration for physical sensors only', () => {
    expect(check(assessCommissioning(input({ calibration: null })), 'CALIBRATION_VALID').status).toBe('MISSING');
    expect(check(assessCommissioning(input({ calibration: { ...input().calibration!, dueAt: '2027-01-01T00:00:00Z' } })), 'CALIBRATION_VALID').status).toBe('FAIL');
    expect(check(assessCommissioning(input({ calibration: { ...input().calibration!, result: 'FAIL' } })), 'CALIBRATION_VALID').status).toBe('FAIL');
    expect(check(assessCommissioning(input({ calibration: { ...input().calibration!, dueAt: null } })), 'CALIBRATION_VALID').status).toBe('MISSING');
    const bms = assessCommissioning(input({ dataPoint: { ...input().dataPoint, source: 'BMS' }, device: null, calibration: null }));
    expect(check(bms, 'CALIBRATION_VALID').status).toBe('NOT_APPLICABLE');
    expect(check(bms, 'DEVICE_IDENTIFIED').status).toBe('NOT_APPLICABLE');
  });

  it('reports a unit mismatch with the parameter and missing identification', () => {
    const a = assessCommissioning(input({ mapping: { ...input().mapping!, parameterUnit: 'kPa' }, device: { ...input().device!, serialNumber: null } }));
    expect(check(a, 'UNIT_MATCHES_PARAMETER').status).toBe('FAIL');
    expect(check(a, 'DEVICE_IDENTIFIED').detail).toContain('serialNumber');
    expect(check(assessCommissioning(input({ mapping: null })), 'MAPPED_TO_EQUIPMENT').status).toBe('MISSING');
  });

  it('refuses a percent-of-span accuracy without a range', () => {
    const a = assessCommissioning(input({ dataPoint: { ...input().dataPoint, measurementRangeMax: null } }));
    expect(check(a, 'ACCURACY_STATED').status).toBe('FAIL');
    expect(check(a, 'MEASUREMENT_RANGE').status).toBe('MISSING');
  });

  it('computes the sensor allowance for each basis', () => {
    const dp = { unit: 'Pa', measurementRangeMin: 0, measurementRangeMax: 500 };
    expect(sensorAllowance({ value: 2, basis: 'PERCENT_OF_READING' }, 300, dp).value).toBeCloseTo(6);
    expect(sensorAllowance({ value: 2, basis: 'PERCENT_OF_SPAN' }, 300, dp).value).toBeCloseTo(10);
    expect(sensorAllowance({ value: 0.01, basis: 'ABSOLUTE', unit: 'kPa' }, 300, dp).value).toBeCloseTo(10);
    expect(sensorAllowance({ value: -1, basis: 'ABSOLUTE' }, 300, dp).value).toBeNull();
  });

  it('derives status from the newest record and the configuration hash', () => {
    const snap = commissioningSnapshot(input());
    expect(commissioningStatus(null, snap.sha256).status).toBe('NOT_COMMISSIONED');
    expect(commissioningStatus({ result: 'PASSED', snapshotSha256: snap.sha256, verificationDecision: null }, snap.sha256).status).toBe('AWAITING_VERIFICATION');
    expect(commissioningStatus({ result: 'PASSED', snapshotSha256: snap.sha256, verificationDecision: 'ACCEPTED' }, snap.sha256).status).toBe('COMMISSIONED');
    expect(commissioningStatus({ result: 'PASSED', snapshotSha256: snap.sha256, verificationDecision: 'REJECTED' }, snap.sha256).status).toBe('FAILED');
    expect(commissioningStatus({ result: 'FAILED', snapshotSha256: snap.sha256, verificationDecision: null }, snap.sha256).status).toBe('FAILED');
    const recal = commissioningSnapshot(input({ calibration: { ...input().calibration!, id: 'cal2' } }));
    expect(recal.sha256).not.toBe(snap.sha256);
    expect(commissioningStatus({ result: 'PASSED', snapshotSha256: snap.sha256, verificationDecision: 'ACCEPTED' }, recal.sha256).status).toBe('RECOMMISSIONING_REQUIRED');
    // the window and reference do not belong to the snapshot: re-reading telemetry does not invalidate it
    expect(commissioningSnapshot(input({ window: { ...input().window, goodMean: 1 } })).sha256).toBe(snap.sha256);
  });
});
